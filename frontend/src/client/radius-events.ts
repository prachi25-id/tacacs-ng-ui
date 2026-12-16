import { client as apiClient } from "@/client/client.gen"

export type RadiusAuthEvent = {
  id: string
  timestamp: string
  username: string
  nas_ip: string
  client_ip: string | null
  result: string
  auth_type: string | null
  reason: string | null
  reply_message: string | null
}

export type RadiusAccountingSession = {
  id: string
  session_id: string
  unique_id: string | null
  username: string
  nas_ip: string
  nas_port: string | null
  framed_ip: string | null
  calling_station_id: string | null
  status: string
  session_time: number
  input_octets: number
  output_octets: number
  terminate_cause: string | null
  start_time: string | null
  stop_time: string | null
  last_update: string
}

type ApiResponse<T> = { 200: T }

const security = [{ scheme: "bearer" as const, type: "http" as const }]

export interface RadiusAuthEventsFilter {
  result?: string
  start_time?: string
  end_time?: string
  username?: string
  nas_ip?: string
}

export interface RadiusAccountingFilter {
  status?: string
  is_active?: boolean
  username?: string
  nas_ip?: string
}

export const RadiusEventsApi = {
  readAuthEvents: (
    skip = 0,
    limit = 10,
    search = "",
    filters?: RadiusAuthEventsFilter,
  ) => {
    const params = new URLSearchParams({
      skip: String(skip),
      limit: String(limit),
    })
    if (search) params.set("search", search)
    if (filters?.result) params.set("result", filters.result)
    if (filters?.start_time) params.set("start_time", filters.start_time)
    if (filters?.end_time) params.set("end_time", filters.end_time)
    if (filters?.username) params.set("username", filters.username)
    if (filters?.nas_ip) params.set("nas_ip", filters.nas_ip)

    return apiClient.get<
      ApiResponse<{ data: RadiusAuthEvent[]; count: number }>,
      any,
      true,
      "data"
    >({
      url: `/api/v1/radius/auth-events/?${params.toString()}`,
      responseStyle: "data",
      security,
    })
  },

  readAccounting: (
    skip = 0,
    limit = 10,
    search = "",
    filters?: RadiusAccountingFilter,
  ) => {
    const params = new URLSearchParams({
      skip: String(skip),
      limit: String(limit),
    })
    if (search) params.set("search", search)
    if (filters?.status) params.set("status", filters.status)
    if (filters?.is_active !== undefined)
      params.set("is_active", String(filters.is_active))
    if (filters?.username) params.set("username", filters.username)
    if (filters?.nas_ip) params.set("nas_ip", filters.nas_ip)

    return apiClient.get<
      ApiResponse<{ data: RadiusAccountingSession[]; count: number }>,
      any,
      true,
      "data"
    >({
      url: `/api/v1/radius/accounting/?${params.toString()}`,
      responseStyle: "data",
      security,
    })
  },
}
