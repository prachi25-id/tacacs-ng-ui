import { client as apiClient } from "@/client/client.gen"

export type RadiusLDAPConfig = {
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

export type RadiusLDAPConfigRequest = {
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

export type LDAPUser = {
  dn: string
  username: string | null
  cn: string | null
  mail: string | null
}

export type LDAPGroup = {
  dn: string
  name: string | null
  member_count: number
  missing_from_ldap?: boolean
}

export type LDAPListResponse<T> = {
  data: T[]
  count: number
}

type ApiResponse<T> = { 200: T }

const security = [{ scheme: "bearer" as const, type: "http" as const }]

export const RadiusLDAPApi = {
  readConfig: () =>
    apiClient.get<ApiResponse<RadiusLDAPConfig>, any, true, "data">({
      url: "/api/v1/radius/ldap/config",
      responseStyle: "data",
      security,
    }),

  saveConfig: (body: RadiusLDAPConfigRequest) =>
    apiClient.put<ApiResponse<RadiusLDAPConfig>, any, true, "data">({
      url: "/api/v1/radius/ldap/config",
      body,
      responseStyle: "data",
      security,
      headers: { "Content-Type": "application/json" },
    }),

  testConnection: () =>
    apiClient.post<ApiResponse<unknown>, any, true, "data">({
      url: "/api/v1/radius/ldap/test",
      responseStyle: "data",
      security,
    }),

  readUsers: () =>
    apiClient.get<ApiResponse<LDAPListResponse<LDAPUser>>, any, true, "data">({
      url: "/api/v1/radius/ldap/users?skip=0&limit=100",
      responseStyle: "data",
      security,
    }),

  readGroups: () =>
    apiClient.get<ApiResponse<LDAPListResponse<LDAPGroup>>, any, true, "data">({
      url: "/api/v1/radius/ldap/groups?skip=0&limit=100",
      responseStyle: "data",
      security,
    }),
}
