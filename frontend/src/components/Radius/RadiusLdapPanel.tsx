import {
  Badge,
  Box,
  Button,
  Flex,
  Heading,
  HStack,
  Input,
  SimpleGrid,
  Text,
} from "@chakra-ui/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { FiDatabase } from "react-icons/fi"
import {
  RadiusLDAPApi,
  type RadiusLDAPConfigRequest,
} from "@/client/radius-ldap"

const initialForm: RadiusLDAPConfigRequest = {
  ldap_url: "",
  bind_dn: "",
  bind_password: "",
  base_dn: "",
  user_search_base: "",
  user_filter: "(uid={username})",
  username_attribute: "uid",
  group_search_base: "",
  group_filter: "(objectClass=groupOfNames)",
  group_member_attribute: "member",
  group_name_attribute: "cn",
  use_ssl: false,
  start_tls: false,
  enabled: false,
}

export function RadiusLdapPanel({
  highlighted = false,
}: {
  highlighted?: boolean
}) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState<RadiusLDAPConfigRequest>(initialForm)

  const configQuery = useQuery({
    queryKey: ["radius-ldap-config"],
    queryFn: () => RadiusLDAPApi.readConfig(),
  })

  useEffect(() => {
    const config = configQuery.data
    if (!config?.configured) return

    setForm({
      ldap_url: config.ldap_url ?? "",
      bind_dn: config.bind_dn ?? "",
      bind_password: "",
      base_dn: config.base_dn ?? "",
      user_search_base: config.user_search_base ?? "",
      user_filter: config.user_filter ?? "(uid={username})",
      username_attribute: config.username_attribute ?? "uid",
      group_search_base: config.group_search_base ?? "",
      group_filter: config.group_filter ?? "(objectClass=groupOfNames)",
      group_member_attribute: config.group_member_attribute ?? "member",
      group_name_attribute: config.group_name_attribute ?? "cn",
      use_ssl: config.use_ssl ?? false,
      start_tls: config.start_tls ?? false,
      enabled: config.enabled ?? false,
    })
  }, [configQuery.data])

  const saveMutation = useMutation({
    mutationFn: () =>
      RadiusLDAPApi.saveConfig({
        ...form,
        ...(form.bind_password ? { bind_password: form.bind_password } : {}),
      }),
    onSuccess: async () => {
      setForm((current) => ({ ...current, bind_password: "" }))
      await queryClient.invalidateQueries({
        queryKey: ["radius-ldap-config"],
      })
      await queryClient.invalidateQueries({
        queryKey: ["radius-ldap-users"],
      })
      await queryClient.invalidateQueries({
        queryKey: ["radius-ldap-groups"],
      })
      await queryClient.invalidateQueries({
        queryKey: ["protocol_sync_status"],
      })
    },
  })

  const testMutation = useMutation({
    mutationFn: () => RadiusLDAPApi.testConnection(),
  })

  const usersQuery = useQuery({
    queryKey: ["radius-ldap-users"],
    queryFn: () => RadiusLDAPApi.readUsers(),
    enabled: Boolean(configQuery.data?.configured && configQuery.data?.enabled),
  })

  const groupsQuery = useQuery({
    queryKey: ["radius-ldap-groups"],
    queryFn: () => RadiusLDAPApi.readGroups(),
    enabled: Boolean(configQuery.data?.configured && configQuery.data?.enabled),
  })

  const updateField = <K extends keyof RadiusLDAPConfigRequest>(
    key: K,
    value: RadiusLDAPConfigRequest[K],
  ) => {
    setForm((current) => ({ ...current, [key]: value }))
  }

  const field = (
    label: string,
    key: keyof RadiusLDAPConfigRequest,
    placeholder = "",
    type = "text",
  ) => (
    <Box>
      <Text fontWeight="medium" fontSize="xs" mb={1}>
        {label}
      </Text>
      <Input
        size="sm"
        type={type}
        value={String(form[key] ?? "")}
        placeholder={placeholder}
        onChange={(event) => updateField(key, event.target.value as never)}
      />
    </Box>
  )

  const toggle = (label: string, key: "enabled" | "use_ssl" | "start_tls") => (
    <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <input
        type="checkbox"
        checked={form[key]}
        onChange={(event) => updateField(key, event.target.checked)}
      />
      <Text fontSize="sm">{label}</Text>
    </label>
  )

  const configured = Boolean(configQuery.data?.configured)
  const passwordIsSet = Boolean(configQuery.data?.password_is_set)

  return (
    <Box
      borderWidth="1px"
      borderColor={highlighted ? "blue.500" : "border.subtle"}
      borderRadius="xl"
      p={5}
      bg="bg.panel"
      shadow={highlighted ? "md" : "sm"}
    >
      <Flex justify="space-between" align="center" wrap="wrap" gap={2} mb={2}>
        <HStack gap={2.5}>
          <Box p={2} bg="blue.muted" borderRadius="lg" color="blue.fg">
            <FiDatabase fontSize="18px" />
          </Box>
          <Box>
            <HStack gap={2}>
              <Heading size="md">RADIUS LDAP</Heading>
              <Badge colorPalette="blue" variant="solid" size="xs">
                RADIUS
              </Badge>
            </HStack>
            <Text color="fg.muted" fontSize="xs">
              Direct LDAP connection for FreeRADIUS, independent of TACACS LDAP
              settings.
            </Text>
          </Box>
        </HStack>
        <Badge colorPalette={configured ? "green" : "gray"} variant="subtle">
          {configured ? "Configured" : "Not configured"}
        </Badge>
      </Flex>

      {configQuery.isLoading && (
        <Text fontSize="sm" mb={3}>
          Loading LDAP configuration...
        </Text>
      )}

      {configQuery.isError && (
        <Text color="red.500" fontSize="sm" mb={3}>
          Could not load LDAP configuration: {String(configQuery.error)}
        </Text>
      )}

      <Box borderWidth="1px" borderRadius="lg" p={4} mt={4} mb={5}>
        <Heading size="sm" mb={3}>
          LDAP Connection Settings
        </Heading>

        <SimpleGrid columns={{ base: 1, md: 2 }} gap={3}>
          {field("LDAP URL", "ldap_url", "ldap://server.example.local:389")}
          {field("Bind DN", "bind_dn", "cn=admin,dc=example,dc=local")}
          {field(
            "Bind password",
            "bind_password",
            passwordIsSet
              ? "Saved password — leave blank to keep it"
              : "Enter bind password",
            "password",
          )}
          {field("Base DN", "base_dn", "dc=example,dc=local")}
          {field(
            "User search base",
            "user_search_base",
            "ou=People,dc=example,dc=local",
          )}
          {field("Username attribute", "username_attribute", "uid")}
          {field("User search filter", "user_filter", "(uid={username})")}
          {field(
            "Group search base",
            "group_search_base",
            "ou=Groups,dc=example,dc=local",
          )}
          {field(
            "Group search filter",
            "group_filter",
            "(objectClass=groupOfNames)",
          )}
          {field("Group member attribute", "group_member_attribute", "member")}
          {field("Group name attribute", "group_name_attribute", "cn")}
        </SimpleGrid>

        <Flex gap={5} wrap="wrap" mt={4}>
          {toggle("Enable RADIUS LDAP", "enabled")}
          {toggle("Use SSL (LDAPS)", "use_ssl")}
          {toggle("Use StartTLS", "start_tls")}
        </Flex>

        <Text color="fg.muted" fontSize="xs" mt={2.5}>
          Choose either LDAPS or StartTLS, not both. The bind password is stored
          by the backend and never returned.
        </Text>

        <Flex gap={3} wrap="wrap" mt={4}>
          <Button
            size="sm"
            colorPalette="blue"
            loading={saveMutation.isPending}
            disabled={configQuery.isLoading}
            onClick={() => saveMutation.mutate()}
          >
            Save configuration
          </Button>

          <Button
            size="sm"
            variant="outline"
            loading={testMutation.isPending}
            disabled={!configured || testMutation.isPending}
            onClick={() => testMutation.mutate()}
          >
            Test connection
          </Button>
        </Flex>

        {saveMutation.isSuccess && (
          <Text color="green.500" fontSize="sm" mt={3}>
            RADIUS LDAP configuration saved.
          </Text>
        )}

        {saveMutation.isError && (
          <Text color="red.500" fontSize="sm" mt={3}>
            Save failed: {String(saveMutation.error)}
          </Text>
        )}

        {testMutation.isSuccess && (
          <Text color="green.500" fontSize="sm" mt={3}>
            LDAP connection test completed successfully.
          </Text>
        )}

        {testMutation.isError && (
          <Text color="red.500" fontSize="sm" mt={3}>
            LDAP connection test failed: {String(testMutation.error)}
          </Text>
        )}
      </Box>

      <SimpleGrid columns={{ base: 1, md: 2 }} gap={4}>
        <Box borderWidth="1px" borderRadius="lg" p={4}>
          <Flex justify="space-between" align="center" mb={2.5}>
            <Heading size="xs">LDAP Users</Heading>
            <Button
              size="xs"
              variant="outline"
              disabled={!configured || !configQuery.data?.enabled}
              loading={usersQuery.isFetching}
              onClick={() => usersQuery.refetch()}
            >
              Refresh
            </Button>
          </Flex>

          {!configQuery.data?.enabled && (
            <Text color="fg.muted" fontSize="xs">
              Save and enable LDAP to browse users.
            </Text>
          )}
          {usersQuery.isError && (
            <Text color="red.500" fontSize="xs">
              {String(usersQuery.error)}
            </Text>
          )}
          {usersQuery.data?.data?.length === 0 && (
            <Text color="fg.muted" fontSize="xs">
              No LDAP users returned.
            </Text>
          )}
          {usersQuery.data?.data?.map((user) => (
            <Box key={user.dn} py={1.5} borderBottomWidth="1px">
              <Text fontWeight="medium" fontSize="xs">
                {user.username ?? user.dn}
              </Text>
              <Text color="fg.muted" fontSize="2xs">
                {user.cn ?? ""}
                {user.mail ? ` • ${user.mail}` : ""}
              </Text>
            </Box>
          ))}
        </Box>

        <Box borderWidth="1px" borderRadius="lg" p={4}>
          <Flex justify="space-between" align="center" mb={2.5}>
            <Heading size="xs">LDAP Groups</Heading>
            <Button
              size="xs"
              variant="outline"
              disabled={!configured || !configQuery.data?.enabled}
              loading={groupsQuery.isFetching}
              onClick={() => groupsQuery.refetch()}
            >
              Refresh
            </Button>
          </Flex>

          {!configQuery.data?.enabled && (
            <Text color="fg.muted" fontSize="xs">
              Save and enable LDAP to browse groups.
            </Text>
          )}
          {groupsQuery.isError && (
            <Text color="red.500" fontSize="xs">
              {String(groupsQuery.error)}
            </Text>
          )}
          {groupsQuery.data?.data?.length === 0 && (
            <Text color="fg.muted" fontSize="xs">
              No LDAP groups returned.
            </Text>
          )}
          {groupsQuery.data?.data
            ?.filter((group) => !group.missing_from_ldap)
            .map((group) => (
              <Box key={group.dn} py={1.5} borderBottomWidth="1px">
                <Text fontWeight="medium" fontSize="xs">
                  {group.name ?? group.dn}
                </Text>
                <Text color="fg.muted" fontSize="2xs">
                  {group.member_count} member(s)
                </Text>
              </Box>
            ))}
        </Box>
      </SimpleGrid>
    </Box>
  )
}
