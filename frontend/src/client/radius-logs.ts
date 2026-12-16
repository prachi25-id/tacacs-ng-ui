import { client as apiClient } from "@/client/client.gen"

export type RadiusLogLine = {
  line_number: number
  timestamp: string
  username: string
  nas_ip: string
  device_name: string
  activity: string
  result: string
  client_id: string
  session_id: string
  session_time: string
  text: string
}

export type RadiusLogsResponse = {
  data: RadiusLogLine[]
  count: number
  file_path: string
}

type ApiResponse<T> = { 200: T }

const security = [{ scheme: "bearer" as const, type: "http" as const }]

export const RadiusLogsApi = {
  readLogs: (skip = 0, limit = 100, search = "") => {
    const params = new URLSearchParams({
      skip: String(skip),
      limit: String(limit),
    })
    if (search) params.set("search", search)
    return apiClient.get<ApiResponse<RadiusLogsResponse>, any, true, "data">({
      url: `/api/v1/radius/logs/?${params.toString()}`,
      responseStyle: "data",
      security,
    })
  },
}
