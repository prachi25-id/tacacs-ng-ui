import {
  Badge,
  Box,
  Button,
  EmptyState,
  Flex,
  Heading,
  HStack,
  IconButton,
  Input,
  SimpleGrid,
  Table,
  Text,
  VStack,
} from "@chakra-ui/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import {
  FiCheck,
  FiCopy,
  FiEye,
  FiEyeOff,
  FiKey,
  FiRefreshCw,
  FiSearch,
} from "react-icons/fi"

import { MavisesService } from "@/client"
import { ProtocolSyncApi } from "@/client/protocol-sync"
import {
  TacacsLDAPApi,
  type TacacsLDAPConfigRequest,
} from "@/client/tacacs-ldap"
import { MavisActionsMenu } from "@/components/Common/MavisActionsMenu"
import { PageSizeSelect } from "@/components/Common/PageSizeSelect"
import { SearchBox } from "@/components/Common/SearchBox"
import AddMavis from "@/components/Mavises/AddMavis"
import LoadMavisTemplate from "@/components/Mavises/LoadMavisTemplate"
import PreviewMavis from "@/components/Mavises/PreviewMavis"
import PendingMavises from "@/components/Pending/PendingMavises"
import {
  PaginationItems,
  PaginationNextTrigger,
  PaginationPrevTrigger,
  PaginationRoot,
} from "@/components/ui/pagination.tsx"
import { extractErrorMessage } from "@/utils"

const DEFAULT_PER_PAGE = 8

const initialLdapForm: TacacsLDAPConfigRequest = {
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

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const handleCopy = () => {
    navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  return (
    <IconButton
      variant="ghost"
      size="xs"
      onClick={handleCopy}
      aria-label="Copy ID"
      color="fg.muted"
      _hover={{ color: "teal.fg" }}
    >
      {copied ? <FiCheck color="green" /> : <FiCopy />}
    </IconButton>
  )
}

function ValueCell({
  mavisKey,
  mavisValue,
}: {
  mavisKey: string
  mavisValue: string
}) {
  const isSecret =
    mavisKey.toLowerCase().includes("passwd") ||
    mavisKey.toLowerCase().includes("password") ||
    mavisKey.toLowerCase().includes("secret") ||
    (mavisKey.toLowerCase().includes("key") &&
      !mavisKey.toUpperCase().endsWith("_KEY"))
  const [showSecret, setShowSecret] = useState(false)

  if (isSecret) {
    return (
      <HStack gap={2}>
        <Text fontFamily="mono" fontSize="sm">
          {showSecret ? mavisValue : "••••••••••••"}
        </Text>
        <IconButton
          variant="ghost"
          size="xs"
          onClick={() => setShowSecret(!showSecret)}
          aria-label={showSecret ? "Hide password" : "Show password"}
          color="fg.muted"
          _hover={{ color: "teal.fg" }}
        >
          {showSecret ? <FiEyeOff /> : <FiEye />}
        </IconButton>
      </HStack>
    )
  }

  return (
    <Text fontFamily="mono" fontSize="sm" truncate maxW="sm">
      {mavisValue}
    </Text>
  )
}

interface TacacsLdapPanelProps {
  page: number
  search?: string
  onPageChange: (page: number) => void
  onSearchChange: (search: string) => void
  highlighted?: boolean
}

export function TacacsLdapPanel({
  page,
  search,
  onPageChange,
  onSearchChange,
  highlighted = false,
}: TacacsLdapPanelProps) {
  const queryClient = useQueryClient()
  const [perPage, setPerPage] = useState(DEFAULT_PER_PAGE)
  const [form, setForm] = useState<TacacsLDAPConfigRequest>(initialLdapForm)

  const ldapConfigQuery = useQuery({
    queryKey: ["tacacs-ldap-config"],
    queryFn: () => TacacsLDAPApi.readConfig(),
  })

  useEffect(() => {
    const config = ldapConfigQuery.data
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
  }, [ldapConfigQuery.data])

  const saveMutation = useMutation({
    mutationFn: () =>
      TacacsLDAPApi.saveConfig({
        ...form,
        ...(form.bind_password ? { bind_password: form.bind_password } : {}),
      }),
    onSuccess: async () => {
      setForm((current) => ({ ...current, bind_password: "" }))
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["tacacs-ldap-config"] }),
        queryClient.invalidateQueries({ queryKey: ["tacacs-ldap-users"] }),
        queryClient.invalidateQueries({ queryKey: ["tacacs-ldap-groups"] }),
        queryClient.invalidateQueries({ queryKey: ["mavises"] }),
        queryClient.invalidateQueries({ queryKey: ["mavises-all"] }),
        queryClient.invalidateQueries({ queryKey: ["protocol_sync_status"] }),
      ])
    },
  })

  const testMutation = useMutation({
    mutationFn: () => TacacsLDAPApi.testConnection(),
  })

  const syncGroupsMutation = useMutation({
    mutationFn: () => ProtocolSyncApi.syncTacacsLdap(),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["tacacs_groups"] }),
        queryClient.invalidateQueries({ queryKey: ["protocol_sync_status"] }),
      ])
    },
  })

  const ldapUsersQuery = useQuery({
    queryKey: ["tacacs-ldap-users"],
    queryFn: () => TacacsLDAPApi.readUsers(),
    enabled: Boolean(
      ldapConfigQuery.data?.configured && ldapConfigQuery.data?.enabled,
    ),
  })

  const ldapGroupsQuery = useQuery({
    queryKey: ["tacacs-ldap-groups"],
    queryFn: () => TacacsLDAPApi.readGroups(),
    enabled: Boolean(
      ldapConfigQuery.data?.configured && ldapConfigQuery.data?.enabled,
    ),
  })

  const { data, isLoading, isPlaceholderData } = useQuery({
    queryFn: () =>
      MavisesService.readMavises({
        skip: (page - 1) * perPage,
        limit: perPage,
        search,
      }),
    queryKey: ["mavises", { page, search, perPage }],
    placeholderData: (prevData) => prevData,
  })

  const mavises = data?.data ?? []
  const count = data?.count ?? 0
  const configured = Boolean(ldapConfigQuery.data?.configured)
  const passwordIsSet = Boolean(ldapConfigQuery.data?.password_is_set)

  const updateField = <K extends keyof TacacsLDAPConfigRequest>(
    key: K,
    value: TacacsLDAPConfigRequest[K],
  ) => {
    setForm((current) => ({ ...current, [key]: value }))
  }

  const field = (
    label: string,
    key: keyof TacacsLDAPConfigRequest,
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

  return (
    <Box
      borderWidth="1px"
      borderColor={highlighted ? "teal.500" : "border.subtle"}
      borderRadius="xl"
      p={5}
      bg="bg.panel"
      shadow={highlighted ? "md" : "sm"}
    >
      <Flex justify="space-between" align="center" wrap="wrap" gap={2} mb={2}>
        <HStack gap={2.5}>
          <Box p={2} bg="teal.muted" borderRadius="lg" color="teal.fg">
            <FiKey fontSize="18px" />
          </Box>
          <Box>
            <HStack gap={2}>
              <Heading size="md">TACACS LDAP (MAVIS)</Heading>
              <Badge colorPalette="teal" variant="solid" size="xs">
                TACACS+
              </Badge>
            </HStack>
            <Text color="fg.muted" fontSize="xs">
              Configure TACACS+ LDAP directory settings for MAVIS authentication
              and automatic 60-second bidirectional group synchronization.
            </Text>
          </Box>
        </HStack>
        <Badge colorPalette={configured ? "green" : "gray"} variant="subtle">
          {configured ? "Configured" : "Not configured"}
        </Badge>
      </Flex>

      {ldapConfigQuery.isLoading && (
        <Text fontSize="sm" mb={3}>
          Loading TACACS LDAP configuration...
        </Text>
      )}

      {ldapConfigQuery.isError && (
        <Text color="red.500" fontSize="sm" mb={3}>
          Could not load TACACS LDAP configuration:{" "}
          {extractErrorMessage(ldapConfigQuery.error)}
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
          {toggle("Enable TACACS LDAP", "enabled")}
          {toggle("Use SSL (LDAPS)", "use_ssl")}
          {toggle("Use StartTLS", "start_tls")}
        </Flex>

        <Text color="fg.muted" fontSize="xs" mt={2.5}>
          Choose either LDAPS or StartTLS, not both. Changes update MAVIS
          settings and synchronize tac_plus-ng automatically; automatic group
          sync runs every 60 seconds when enabled.
        </Text>

        <Flex gap={3} wrap="wrap" mt={4}>
          <Button
            size="sm"
            colorPalette="teal"
            loading={saveMutation.isPending}
            disabled={ldapConfigQuery.isLoading}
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

          <Button
            size="sm"
            variant="outline"
            loading={syncGroupsMutation.isPending}
            disabled={!configured || syncGroupsMutation.isPending}
            onClick={() => syncGroupsMutation.mutate()}
          >
            <FiRefreshCw />
            Sync groups now
          </Button>
        </Flex>

        {saveMutation.isSuccess && (
          <Text color="green.500" fontSize="sm" mt={3}>
            TACACS LDAP configuration saved and synchronized.
          </Text>
        )}

        {saveMutation.isError && (
          <Text color="red.500" fontSize="sm" mt={3}>
            Save failed: {extractErrorMessage(saveMutation.error)}
          </Text>
        )}

        {testMutation.isSuccess && (
          <Text color="green.500" fontSize="sm" mt={3}>
            TACACS LDAP connection test completed successfully.
          </Text>
        )}

        {testMutation.isError && (
          <Text color="red.500" fontSize="sm" mt={3}>
            TACACS LDAP connection test failed:{" "}
            {extractErrorMessage(testMutation.error)}
          </Text>
        )}

        {syncGroupsMutation.isSuccess && (
          <Text color="green.500" fontSize="sm" mt={3}>
            Group sync complete: {syncGroupsMutation.data.created_count} added,{" "}
            {syncGroupsMutation.data.retained_count} retained,{" "}
            {syncGroupsMutation.data.deleted_count} removed.
          </Text>
        )}

        {syncGroupsMutation.isError && (
          <Text color="red.500" fontSize="sm" mt={3}>
            Group sync failed: {extractErrorMessage(syncGroupsMutation.error)}
          </Text>
        )}
      </Box>

      <SimpleGrid columns={{ base: 1, md: 2 }} gap={4} mb={6}>
        <Box borderWidth="1px" borderRadius="lg" p={4}>
          <Flex justify="space-between" align="center" mb={2.5}>
            <Heading size="xs">LDAP Users</Heading>
            <Button
              size="xs"
              variant="outline"
              disabled={!configured || !ldapConfigQuery.data?.enabled}
              loading={ldapUsersQuery.isFetching}
              onClick={() => ldapUsersQuery.refetch()}
            >
              Refresh
            </Button>
          </Flex>

          {!ldapConfigQuery.data?.enabled && (
            <Text color="fg.muted" fontSize="xs">
              Save and enable LDAP to browse users.
            </Text>
          )}
          {ldapUsersQuery.isError && (
            <Text color="red.500" fontSize="xs">
              {extractErrorMessage(ldapUsersQuery.error)}
            </Text>
          )}
          {ldapUsersQuery.data?.data?.length === 0 && (
            <Text color="fg.muted" fontSize="xs">
              No LDAP users returned.
            </Text>
          )}
          {ldapUsersQuery.data?.data?.map((user) => (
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
              disabled={!configured || !ldapConfigQuery.data?.enabled}
              loading={ldapGroupsQuery.isFetching}
              onClick={() => ldapGroupsQuery.refetch()}
            >
              Refresh
            </Button>
          </Flex>

          {!ldapConfigQuery.data?.enabled && (
            <Text color="fg.muted" fontSize="xs">
              Save and enable LDAP to browse groups.
            </Text>
          )}
          {ldapGroupsQuery.isError && (
            <Text color="red.500" fontSize="xs">
              {extractErrorMessage(ldapGroupsQuery.error)}
            </Text>
          )}
          {ldapGroupsQuery.data?.data?.length === 0 && (
            <Text color="fg.muted" fontSize="xs">
              No LDAP groups returned.
            </Text>
          )}
          {ldapGroupsQuery.data?.data?.map((group) => (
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

      <Flex
        mt={2}
        pt={4}
        borderTopWidth="1px"
        align="center"
        justify="space-between"
        gap={3}
        wrap="wrap"
      >
        <HStack gap={2} wrap="wrap">
          <Heading size="sm" mr={2}>
            MAVIS Environment Variables
          </Heading>
          <Badge colorPalette={count > 0 ? "green" : "gray"} variant="subtle">
            {count} {count === 1 ? "variable" : "variables"}
          </Badge>
        </HStack>
        <SearchBox
          initialValue={search}
          onSearch={onSearchChange}
          placeholder="Search key, value..."
        />
      </Flex>

      <HStack gap={2} wrap="wrap" mt={2}>
        <AddMavis />
        <LoadMavisTemplate />
        <PreviewMavis />
      </HStack>

      {isLoading ? (
        <PendingMavises />
      ) : mavises.length === 0 ? (
        <EmptyState.Root>
          <EmptyState.Content>
            <EmptyState.Indicator>
              <FiSearch />
            </EmptyState.Indicator>
            <VStack textAlign="center">
              <EmptyState.Title>No MAVIS LDAP variables yet</EmptyState.Title>
              <EmptyState.Description>
                Save LDAP Connection Settings above, add a MAVIS entry, or load
                a Configure Guide template.
              </EmptyState.Description>
            </VStack>
          </EmptyState.Content>
        </EmptyState.Root>
      ) : (
        <>
          <Box
            borderWidth="1px"
            borderRadius="lg"
            overflowX="auto"
            mt={4}
            bg="bg.panel"
          >
            <Table.Root size="sm">
              <Table.Header bg="bg.muted">
                <Table.Row>
                  <Table.ColumnHeader>ID</Table.ColumnHeader>
                  <Table.ColumnHeader>Key</Table.ColumnHeader>
                  <Table.ColumnHeader>Value</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">
                    Actions
                  </Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {mavises.map((mavis) => (
                  <Table.Row
                    key={mavis.id}
                    opacity={isPlaceholderData ? 0.5 : 1}
                    _hover={{ bg: "bg.muted/50" }}
                  >
                    <Table.Cell>
                      <HStack gap={1}>
                        <Text fontFamily="mono" fontSize="xs" color="fg.muted">
                          {mavis.id.substring(0, 8)}...
                        </Text>
                        <CopyButton text={mavis.id} />
                      </HStack>
                    </Table.Cell>
                    <Table.Cell>
                      <Badge
                        variant="subtle"
                        colorPalette="teal"
                        fontFamily="mono"
                        size="sm"
                      >
                        {mavis.mavis_key}
                      </Badge>
                    </Table.Cell>
                    <Table.Cell>
                      <ValueCell
                        mavisKey={mavis.mavis_key}
                        mavisValue={mavis.mavis_value}
                      />
                    </Table.Cell>
                    <Table.Cell textAlign="right">
                      <MavisActionsMenu mavis={mavis} />
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </Box>

          <Flex
            justifyContent="space-between"
            align="center"
            mt={4}
            wrap="wrap"
            gap={2}
          >
            <PageSizeSelect
              value={perPage}
              onChange={(n) => {
                setPerPage(n)
                onPageChange(1)
              }}
            />
            <PaginationRoot
              count={count}
              pageSize={perPage}
              page={page}
              onPageChange={({ page: nextPage }) => onPageChange(nextPage)}
            >
              <Flex>
                <PaginationPrevTrigger />
                <PaginationItems />
                <PaginationNextTrigger />
              </Flex>
            </PaginationRoot>
          </Flex>
        </>
      )}
    </Box>
  )
}
