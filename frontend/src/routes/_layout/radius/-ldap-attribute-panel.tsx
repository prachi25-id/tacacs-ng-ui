import { Box, Button, Flex, Heading, Input, Text } from "@chakra-ui/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { client as apiClient } from "@/client/client.gen"
import {
  type LDAPGroup,
  type LDAPUser,
  RadiusLDAPApi,
} from "@/client/radius-ldap"

type LDAPAttribute = {
  id: string
  group_dn: string
  attribute: string
  operator: string
  value: string
}

const security = [{ scheme: "bearer" as const, type: "http" as const }]

async function readGroupAttributes(groupDn: string) {
  return apiClient.get<any, any, true, "data">({
    url: `/api/v1/radius/ldap/groups/${encodeURIComponent(groupDn)}/attributes`,
    responseStyle: "data",
    security,
  })
}

async function createGroupAttribute(
  groupDn: string,
  kind: "check" | "reply",
  payload: { attribute: string; operator: string; value: string },
) {
  return apiClient.post<any, any, true, "data">({
    url: `/api/v1/radius/ldap/groups/${encodeURIComponent(groupDn)}/${kind}-attributes`,
    body: payload,
    responseStyle: "data",
    security,
    headers: { "Content-Type": "application/json" },
  })
}

async function updateGroupAttribute(
  id: string,
  kind: "check" | "reply",
  payload: { attribute: string; operator: string; value: string },
) {
  return apiClient.put<any, any, true, "data">({
    url: `/api/v1/radius/ldap/groups/${kind}-attributes/${id}`,
    body: payload,
    responseStyle: "data",
    security,
    headers: { "Content-Type": "application/json" },
  })
}

async function deleteGroupAttribute(id: string, kind: "check" | "reply") {
  return apiClient.delete<any, any, true, "data">({
    url: `/api/v1/radius/ldap/groups/${kind}-attributes/${id}`,
    responseStyle: "data",
    security,
  })
}

export function LDAPAttributePanel({ kind }: { kind: "check" | "reply" }) {
  const queryClient = useQueryClient()
  const isCheck = kind === "check"
  const title = isCheck ? "LDAP Check Attributes" : "LDAP Reply Attributes"
  const operatorDefault = isCheck ? "==" : ":="

  const [ownerType, setOwnerType] = useState<"user" | "group">("user")
  const [ownerDn, setOwnerDn] = useState("")
  const [attribute, setAttribute] = useState("")
  const [operator, setOperator] = useState(operatorDefault)
  const [value, setValue] = useState("")
  const [editing, setEditing] = useState<LDAPAttribute | null>(null)

  const usersQuery = useQuery({
    queryKey: ["radius-ldap-users"],
    queryFn: () => RadiusLDAPApi.readUsers(),
    retry: 1,
  })

  const groupsQuery = useQuery({
    queryKey: ["radius-ldap-groups"],
    queryFn: () => RadiusLDAPApi.readGroups(),
    retry: 1,
  })

  const selectedGroupQuery = useQuery({
    queryKey: ["radius-ldap-group-attributes", ownerDn],
    queryFn: () => readGroupAttributes(ownerDn),
    enabled: ownerType === "group" && !!ownerDn,
    retry: 1,
  })

  const users: LDAPUser[] = (usersQuery.data as any)?.data ?? []
  const groups: LDAPGroup[] = (groupsQuery.data as any)?.data ?? []

  const response = selectedGroupQuery.data as any
  const isMissingFromLdap = Boolean(response?.missing_from_ldap)
  const rows: LDAPAttribute[] = response
    ? ((isCheck ? response.check_attributes : response.reply_attributes) ?? [])
    : []

  const resetForm = () => {
    setEditing(null)
    setAttribute("")
    setOperator(operatorDefault)
    setValue("")
  }

  const createMutation = useMutation({
    mutationFn: () => {
      if (ownerType !== "group") {
        throw new Error(
          "LDAP user attribute saving requires the LDAP user attribute backend API, which is not installed yet.",
        )
      }
      return createGroupAttribute(ownerDn, kind, {
        attribute,
        operator,
        value,
      })
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["radius-ldap-group-attributes", ownerDn],
        }),
        queryClient.invalidateQueries({ queryKey: ["protocol_sync_status"] }),
      ])
      resetForm()
    },
  })

  const updateMutation = useMutation({
    mutationFn: () => {
      if (!editing) throw new Error("No attribute selected")
      return updateGroupAttribute(editing.id, kind, {
        attribute,
        operator,
        value,
      })
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["radius-ldap-group-attributes", ownerDn],
        }),
        queryClient.invalidateQueries({ queryKey: ["protocol_sync_status"] }),
      ])
      resetForm()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteGroupAttribute(id, kind),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["radius-ldap-group-attributes", ownerDn],
        }),
        queryClient.invalidateQueries({ queryKey: ["radius-ldap-groups"] }),
        queryClient.invalidateQueries({ queryKey: ["protocol_sync_status"] }),
      ])
    },
  })

  const startEdit = (item: LDAPAttribute) => {
    setEditing(item)
    setAttribute(item.attribute)
    setOperator(item.operator)
    setValue(item.value)
  }

  const busy = createMutation.isPending || updateMutation.isPending
  const directoryLoading = usersQuery.isLoading || groupsQuery.isLoading
  const directoryError = usersQuery.error || groupsQuery.error

  return (
    <Box borderWidth="1px" borderRadius="lg" p={4} mt={6}>
      <Heading size="md" mb={2}>
        {title}
      </Heading>
      <Text color="gray.500" fontSize="sm" mb={4}>
        Select identities directly from the configured LDAP directory. These are
        LDAP entries, not local RADIUS users or groups.
      </Text>

      {directoryLoading && <Text mb={3}>Loading LDAP directory...</Text>}
      {directoryError && (
        <Text color="red.500" mb={3}>
          Unable to load LDAP directory. Check that RADIUS LDAP is configured
          and enabled.
        </Text>
      )}

      <Flex gap={3} wrap="wrap" align="end">
        <Box minW="150px" flex="1">
          <Text mb={1}>LDAP Owner Type</Text>
          <select
            value={ownerType}
            onChange={(e) => {
              setOwnerType(e.target.value as "user" | "group")
              setOwnerDn("")
              resetForm()
            }}
            style={{
              width: "100%",
              padding: "9px",
              borderRadius: "6px",
              border: "1px solid #999",
            }}
          >
            <option value="user">LDAP User</option>
            <option value="group">LDAP Group</option>
          </select>
        </Box>

        <Box minW="240px" flex="2">
          <Text mb={1}>
            {ownerType === "user" ? "LDAP User" : "LDAP Group"}
          </Text>
          <select
            value={ownerDn}
            onChange={(e) => {
              setOwnerDn(e.target.value)
              resetForm()
            }}
            style={{
              width: "100%",
              padding: "9px",
              borderRadius: "6px",
              border: "1px solid #999",
            }}
          >
            <option value="">Select LDAP {ownerType}</option>
            {ownerType === "user" &&
              users.map((user) => (
                <option key={user.dn} value={user.dn}>
                  {user.username || user.cn || user.dn}
                </option>
              ))}
            {ownerType === "group" &&
              groups.map((group) => (
                <option key={group.dn} value={group.dn}>
                  {group.missing_from_ldap
                    ? `${group.name || group.dn} (deleted from LDAP — orphaned)`
                    : `${group.name || group.dn} (${group.member_count} members)`}
                </option>
              ))}
          </select>
        </Box>
      </Flex>

      {ownerType === "user" && ownerDn && (
        <Text color="orange.500" fontSize="sm" mt={3}>
          LDAP user selection is connected to the live directory. Saving
          user-specific attributes will be enabled after its backend API and
          policy integration are added.
        </Text>
      )}

      {ownerType === "group" && ownerDn && (
        <Box mt={4}>
          {isMissingFromLdap ? (
            <Text color="orange.500" fontSize="sm" mb={3}>
              This LDAP group no longer exists in the directory. Delete its
              orphaned attributes below to clear RADIUS validation errors.
            </Text>
          ) : (
            <>
              <Heading size="sm" mb={3}>
                {editing
                  ? "Edit LDAP Group Attribute"
                  : "Add LDAP Group Attribute"}
              </Heading>

              <Flex gap={3} wrap="wrap" align="end">
                <Box minW="180px" flex="2">
                  <Text mb={1}>Attribute</Text>
                  <Input
                    value={attribute}
                    onChange={(e) => setAttribute(e.target.value)}
                    placeholder="e.g. Reply-Message"
                  />
                </Box>
                <Box minW="100px">
                  <Text mb={1}>Operator</Text>
                  <Input
                    value={operator}
                    onChange={(e) => setOperator(e.target.value)}
                    maxLength={2}
                  />
                </Box>
                <Box minW="180px" flex="2">
                  <Text mb={1}>Value</Text>
                  <Input
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    placeholder="Attribute value"
                  />
                </Box>
              </Flex>

              <Flex gap={2} mt={3}>
                <Button
                  colorPalette="blue"
                  disabled={
                    !attribute.trim() ||
                    !operator.trim() ||
                    !value.trim() ||
                    busy
                  }
                  loading={busy}
                  onClick={() =>
                    editing ? updateMutation.mutate() : createMutation.mutate()
                  }
                >
                  {editing ? "Save Changes" : "Add LDAP Group Attribute"}
                </Button>
                {editing && (
                  <Button variant="outline" onClick={resetForm}>
                    Cancel
                  </Button>
                )}
              </Flex>

              {(createMutation.isError || updateMutation.isError) && (
                <Text color="red.500" mt={2}>
                  {String(createMutation.error ?? updateMutation.error)}
                </Text>
              )}
            </>
          )}

          <Heading size="sm" mt={5} mb={3}>
            Configured LDAP {isCheck ? "Check" : "Reply"} Attributes
          </Heading>

          {selectedGroupQuery.isLoading ? (
            <Text>Loading configured attributes...</Text>
          ) : selectedGroupQuery.isError ? (
            <Text color="red.500">
              Unable to load attributes for this LDAP group.
              {String(selectedGroupQuery.error)}
            </Text>
          ) : rows.length === 0 ? (
            <Text color="gray.500">
              No attributes configured for this group.
            </Text>
          ) : (
            rows.map((item) => (
              <Box
                key={item.id}
                borderWidth="1px"
                borderRadius="md"
                p={3}
                mb={2}
              >
                <Flex
                  justify="space-between"
                  align="center"
                  gap={3}
                  wrap="wrap"
                >
                  <Box flex="1" minW="180px">
                    <Text fontWeight="semibold">
                      {item.attribute} {item.operator} {item.value}
                    </Text>
                    <Text color="gray.500" fontSize="xs">
                      {item.group_dn}
                    </Text>
                  </Box>
                  <Flex gap={2}>
                    {!isMissingFromLdap && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => startEdit(item)}
                      >
                        Edit
                      </Button>
                    )}
                    <Button
                      size="sm"
                      colorPalette="red"
                      variant="outline"
                      loading={deleteMutation.isPending}
                      onClick={() => deleteMutation.mutate(item.id)}
                    >
                      Delete
                    </Button>
                  </Flex>
                </Flex>
              </Box>
            ))
          )}

          {deleteMutation.isError && (
            <Text color="red.500">{String(deleteMutation.error)}</Text>
          )}
        </Box>
      )}
    </Box>
  )
}
