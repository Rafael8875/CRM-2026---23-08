import { createFileRoute } from '@tanstack/react-router'
import { supabaseAdmin } from '@/integrations/supabase/client.server'
import { mergeConfig, sendWhatsAppText, buildEventMessage, onlyDigits } from '@/lib/whatsapp.server'
import { brandLabel, normalizeStations } from '@/lib/stations'

// Cron de notificações de evento pelo WhatsApp (serviço intermediário).
// Chamado de hora em hora com Authorization: Bearer <CRON_SECRET>.
//  - whatsapp_1d: evento AMANHÃ, a partir da hora configurada (padrão 9h)
//  - whatsapp_day: evento HOJE, a partir da hora configurada (padrão 8h)
// event_reminders (unique contract_id+reminder_type) evita duplicar.

const TZ = 'America/Maceio'

function localParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hour12: false,
  }).formatToParts(date)
  const get = (t: string) => parts.find((p) => p.type === t)?.value || ''
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) % 24 }
}

function addDays(dateStr: string, days: number) {
  const d = new Date(`${dateStr}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export const Route = createFileRoute('/api/public/cron/event-alerts')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const authHeader = request.headers.get('Authorization')
        const expectedHeader = `Bearer ${process.env['CRON_SECRET']}`
        if (!authHeader || authHeader !== expectedHeader) {
          if (process.env['CRON_SECRET'] || process.env['NODE_ENV'] === 'production') {
            return new Response('Unauthorized', { status: 401 })
          }
        }

        const supabase = supabaseAdmin as any
        const now = new Date()
        const { date: today, hour } = localParts(now)
        const tomorrow = addDays(today, 1)

        const from = new Date(now.getTime() - 12 * 60 * 60 * 1000).toISOString()
        const to = new Date(now.getTime() + 48 * 60 * 60 * 1000).toISOString()
        const { data: contracts, error } = await supabase
          .from('contracts')
          .select('*, clients(name)')
          .gte('event_date_time', from)
          .lte('event_date_time', to)
          .neq('status', 'Cancelado')

        if (error) {
          console.error('Erro ao buscar contratos para alerta:', error)
          return new Response('Error fetching contracts', { status: 500 })
        }

        const results: any[] = []
        const settingsCache = new Map<string, any>()

        for (const contract of contracts || []) {
          if (!contract.event_date_time) continue
          const eventDate = localParts(new Date(contract.event_date_time)).date

          let settings = settingsCache.get(contract.user_id)
          if (settings === undefined) {
            const { data } = await supabase
              .from('notification_settings')
              .select('*')
              .eq('user_id', contract.user_id)
              .maybeSingle()
            settings = data || null
            settingsCache.set(contract.user_id, settings)
          }
          if (!settings || settings.enabled === false) {
            results.push({ contractId: contract.id, status: 'sem_configuracao' })
            continue
          }

          const kinds: Array<'whatsapp_1d' | 'whatsapp_day'> = []
          if (eventDate === tomorrow && hour >= (settings.hour_before ?? 9)) kinds.push('whatsapp_1d')
          if (eventDate === today && hour >= (settings.hour_day ?? 8)) kinds.push('whatsapp_day')

          for (const kind of kinds) {
            const { data: existing } = await supabase
              .from('event_reminders')
              .select('id')
              .eq('contract_id', contract.id)
              .eq('reminder_type', kind)
              .maybeSingle()
            if (existing) continue

            const numbers: string[] = (settings.notify_numbers || []).map(onlyDigits).filter(Boolean)
            if (!numbers.length) {
              results.push({ contractId: contract.id, kind, status: 'sem_numeros' })
              continue
            }

            const message = buildEventMessage(kind, {
              clientName: contract.clients?.name || 'Cliente',
              eventDateTime: contract.event_date_time,
              location: contract.event_location,
              address: contract.event_address,
              service: contract.service_description,
              brand: contract.brand ? brandLabel(contract.brand) : null,
              stations: normalizeStations(contract.stations).map((s) => s.label),
            })

            const config = mergeConfig(settings)
            let allOk = true
            for (const number of numbers) {
              try {
                const r = await sendWhatsAppText(config, number, message)
                if (!r.ok) {
                  allOk = false
                  console.error(`[WHATSAPP ${kind}] ${number} HTTP ${r.status}: ${r.body}`)
                }
              } catch (e) {
                allOk = false
                console.error(`[WHATSAPP ${kind}] erro ao enviar para ${number}:`, e)
              }
            }

            if (allOk) {
              await supabase.from('event_reminders').insert([{
                contract_id: contract.id,
                user_id: contract.user_id,
                reminder_type: kind,
              }])
              results.push({ contractId: contract.id, kind, status: 'notified', numbers })
            } else {
              results.push({ contractId: contract.id, kind, status: 'falha_envio' })
            }
          }
        }

        return new Response(JSON.stringify({
          processed: contracts?.length || 0,
          results,
          timestamp: now.toISOString(),
        }), { headers: { 'Content-Type': 'application/json' } })
      },
    },
  },
})
