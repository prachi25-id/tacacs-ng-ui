import { client as apiClient } from "@/client/client.gen"
import type {
  LDAPGroup,
  LDAPListResponse,
  LDAPUser,
} from "@/client/radius-ldap"

export type TacacsLDAPConfig = {
  configured: boolean
  ldap_url: string
  bind_dn: string
  base_dn: string
  user_search_base: string
  user_filter: string
  username_attribute: string
  group_search_base: string
  group_filter: string
  group_member_attribute: string
  group_name_attribute: string
  use_ssl: boolean
  start_tls: boolean
  enabled: boolean
  password_is_set: boolean
}

export type TacacsLDAPConfigRequest = {
  ldap_url: string
  bind_dn: string
  bind_password?: string
  base_dn: string
  user_search_base: string
  user_filter: string
  username_attribute: string
  group_search_base: string
  group_filter: string
  group_member_attribute: string
  group_name_attribute: string
  use_ssl: boolean
  start_tls: boolean
  enabled: boolean
}

type ApiResponse<T> = { 200: T }

const security = [{ scheme: "bearer" as const, type: "http" as const }]

export const TacacsLDAPApi = {
  readConfig: () =>
    apiClient.get<ApiResponse<TacacsLDAPConfig>, any, true, "data">({
      url: "/api/v1/mavises/ldap/config",
      responseStyle: "data",
      security,
    }),

  saveConfig: (body: TacacsLDAPConfigRequest) =>
    apiClient.put<ApiResponse<TacacsLDAPConfig>, any, true, "data">({
      url: "/api/v1/mavises/ldap/config",
      body,
      responseStyle: "data",
      security,
      headers: { "Content-Type": "application/json" },
    }),

  testConnection: () =>
    apiClient.post<ApiResponse<{ status: string; message: string }>, any, true, "data">(
      {
        url: "/api/v1/mavises/ldap/test",
        responseStyle: "data",
        security,
      },
    ),

  readUsers: () =>
    apiClient.get<ApiResponse<LDAPListResponse<LDAPUser>>, any, true, "data">({
      url: "/api/v1/mavises/ldap/users?skip=0&limit=100",
      responseStyle: "data",
      security,
    }),

  readGroups: () =>
    apiClient.get<ApiResponse<LDAPListResponse<LDAPGroup>>, any, true, "data">({
      url: "/api/v1/mavises/ldap/groups?skip=0&limit=100",
      responseStyle: "data",
      security,
    }),
}
