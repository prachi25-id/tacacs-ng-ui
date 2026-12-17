import { client as apiClient } from "@/client/client.gen"

export type ProtocolSyncStatus = {
  protocol: "tacacs" | "radius" | string
  status:
    | "in_sync"
    | "pending"
    | "validation_failed"
    | "reload_failed"
    | "rolled_back"
    | "error"
    | string
  pending_sync: boolean
  service_running: boolean
  runtime_available: boolean
  last_synced_at: string | null
  last_attempt_at: string | null
  validation_status: string | null
  validation_error: string | null
  reload_status: string | null
  rolled_back: boolean
  error_message: string | null
  active_config_hash: string | null
  candidate_config_hash: string | null
  last_trigger: string | null
  updated_at: string | null
}

export type TacacsLdapSyncResult = {
  discovered_count: number
  created_count: number
  retained_count: number
  deleted_count: number
  created_groups: string[]
  deleted_groups: string[]
  config_validation: string
  activation: string
  message: string
}

type ApiResponse<T> = { 200: T }

const security = [{ scheme: "bearer" as const, type: "http" as const }]

export const ProtocolSyncApi = {
  readAll: () =>
    apiClient.get<
      ApiResponse<{ tacacs: ProtocolSyncStatus; radius: ProtocolSyncStatus }>,
      any,
      true,
      "data"
    >({
      url: "/api/v1/sync/protocol-status",
      responseStyle: "data",
      security,
    }),

  readTacacs: () =>
    apiClient.get<ApiResponse<ProtocolSyncStatus>, any, true, "data">({
      url: "/api/v1/tacacs_configs/sync-status",
      responseStyle: "data",
      security,
    }),

  syncTacacs: () =>
    apiClient.post<ApiResponse<ProtocolSyncStatus>, any, true, "data">({
      url: "/api/v1/tacacs_configs/sync",
      responseStyle: "data",
      security,
    }),

  readRadius: () =>
    apiClient.get<ApiResponse<ProtocolSyncStatus>, any, true, "data">({
      url: "/api/v1/radius/service/sync-status",
      responseStyle: "data",
      security,
    }),

  syncRadius: () =>
    apiClient.post<ApiResponse<{ message: string }>, any, true, "data">({
      url: "/api/v1/radius/service/reload",
      responseStyle: "data",
      security,
    }),

  syncTacacsLdap: () =>
    apiClient.post<ApiResponse<TacacsLdapSyncResult>, any, true, "data">({
      url: "/api/v1/tacacs_groups/sync-ldap",
      responseStyle: "data",
      security,
    }),
}
