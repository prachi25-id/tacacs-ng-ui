import { client as apiClient } from "@/client/client.gen"

export type RadiusServiceStatus = {
  running: boolean
  pid: number | null
  uptime: string | null
  config_valid: boolean
  active_sessions: number
  total_nas_clients: number
  message: string | null
}

export type RadiusServiceValidation = {
  valid: boolean
  output: string
  error: string | null
}

export type RadiusConfigPreview = Record<string, string>

type ApiResponse<T> = { 200: T }

const security = [{ scheme: "bearer" as const, type: "http" as const }]

export const RadiusServiceApi = {
  readStatus: () =>
    apiClient.get<ApiResponse<RadiusServiceStatus>, any, true, "data">({
      url: "/api/v1/radius/service/status",
      responseStyle: "data",
      security,
    }),

  readPreview: () =>
    apiClient.get<ApiResponse<RadiusConfigPreview>, any, true, "data">({
      url: "/api/v1/radius/service/preview",
      responseStyle: "data",
      security,
    }),

  validate: () =>
    apiClient.post<ApiResponse<RadiusServiceValidation>, any, true, "data">({
      url: "/api/v1/radius/service/validate",
      responseStyle: "data",
      security,
    }),

  reload: () =>
    apiClient.post<ApiResponse<{ message: string }>, any, true, "data">({
      url: "/api/v1/radius/service/reload",
      responseStyle: "data",
      security,
    }),
}
