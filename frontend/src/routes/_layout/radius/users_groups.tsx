import {
  Alert,
  Badge,
  Box,
  Button,
  Container,
  Flex,
  Grid,
  GridItem,
  Heading,
  HStack,
  Input,
  Spinner,
  Tabs,
  Text,
  Textarea,
  VStack,
} from "@chakra-ui/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { useState } from "react"
import {
  FiCheckCircle,
  FiEdit2,
  FiKey,
  FiPlus,
  FiShield,
  FiTrash2,
  FiUserPlus,
  FiUsers,
} from "react-icons/fi"
import { RadiusUsersGroupsService } from "@/client"
import { RadiusServiceApi } from "@/client/radius-service"
import { PageHeader } from "@/components/Common/PageHeader"
import { ProtocolSyncBanner } from "@/components/Common/ProtocolSyncBanner"
import { SearchBox } from "@/components/Common/SearchBox"
import {
  normalizeList,
  type RadiusGroupItem,
  RadiusGroupsSection,
  type RadiusMembershipItem,
} from "@/components/Radius/RadiusGroupsSection"
import useCustomToast from "@/hooks/useCustomToast"
import { extractErrorMessage } from "@/utils"

export const Route = createFileRoute("/_layout/radius/users_groups")({
  component: RadiusLocalUsersPage,
})

type LocalRadiusUser = {
  id: string
  username: string
  description: string | null
  enabled: boolean
  password_is_set?: boolean
}

type LocalAttributeItem = {
  id: string
  user_id: string | null
  group_id: string | null
  attribute: string
  operator: string
  value: string
}

const COMMON_REPLY_ATTRIBUTES = [
  { attribute: "Reply-Message", operator: ":=", example: "Welcome" },
  { attribute: "Service-Type", operator: ":=", example: "Administrative-User" },
  { attribute: "Aruba-Priv-Admin-User", operator: ":=", example: "15" },
  { attribute: "Cisco-AVPair", operator: "+=", example: "shell:priv-lvl=15" },
  { attribute: "Session-Timeout", operator: ":=", example: "3600" },
]

// ─── User Policy Inspector (Memberships + Reply Attributes for selected user) ─

function UserPolicyInspector({
  user,
  groups,
  memberships,
  replyAttributes,
}: {
  user: LocalRadiusUser
  groups: RadiusGroupItem[]
  memberships: RadiusMembershipItem[]
  replyAttributes: LocalAttributeItem[]
}) {
  const client = useQueryClient()
  const { showSuccessToast, showErrorToast } = useCustomToast()

  const [selectedGroupId, setSelectedGroupId] = useState("")
  const [showNewGroup, setShowNewGroup] = useState(false)
  const [newGroupName, setNewGroupName] = useState("")
  const [newGroupDesc, setNewGroupDesc] = useState("")

  const [attrOwnerType, setAttrOwnerType] = useState<"user" | "group">("user")
  const [attrGroupId, setAttrGroupId] = useState("")
  const [editingAttr, setEditingAttr] = useState<LocalAttributeItem | null>(
    null,
  )
  const [attribute, setAttribute] = useState("")
  const [operator, setOperator] = useState(":=")
  const [value, setValue] = useState("")

  const userMemberships = memberships.filter((m) => m.user_id === user.id)
  const assignedGroupIds = new Set(userMemberships.map((m) => m.group_id))
  const availableGroups = groups.filter((g) => !assignedGroupIds.has(g.id))

  const activeGroupId =
    attrGroupId || userMemberships[0]?.group_id || groups[0]?.id || ""

  const targetReplyAttrs =
    attrOwnerType === "user"
      ? replyAttributes.filter((a) => a.user_id === user.id)
      : replyAttributes.filter((a) => a.group_id === activeGroupId)

  const assignMembership = useMutation({
    mutationFn: (groupId: string) =>
      RadiusUsersGroupsService.createRadiusMembership({
        radiusMembershipCreateRequest: { user_id: user.id, group_id: groupId },
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["radius-memberships"] })
      setSelectedGroupId("")
      showSuccessToast(`Assigned ${user.username} to group.`)
    },
    onError: (err: unknown) => {
      showErrorToast(
        err instanceof Error ? err.message : "Could not assign membership.",
      )
    },
  })

  const createGroupAndAssign = useMutation({
    mutationFn: async () => {
      const created = (await RadiusUsersGroupsService.createRadiusGroup({
        radiusGroupCreateRequest: {
          name: newGroupName.trim(),
          description: newGroupDesc.trim() || null,
          enabled: true,
        },
      })) as RadiusGroupItem
      await RadiusUsersGroupsService.createRadiusMembership({
        radiusMembershipCreateRequest: {
          user_id: user.id,
          group_id: created.id,
        },
      })
      return created
    },
    onSuccess: async (created) => {
      await client.invalidateQueries({ queryKey: ["radius-groups"] })
      await client.invalidateQueries({ queryKey: ["radius-memberships"] })
      await client.invalidateQueries({
        queryKey: ["config_count_radius_groups"],
      })
      setNewGroupName("")
      setNewGroupDesc("")
      setShowNewGroup(false)
      setAttrGroupId(created.id)
      showSuccessToast(`Created group "${created.name}" and assigned user.`)
    },
    onError: (err: unknown) => {
      showErrorToast(
        err instanceof Error ? err.message : "Could not create/assign group.",
      )
    },
  })

  const removeMembership = useMutation({
    mutationFn: (membershipId: string) =>
      RadiusUsersGroupsService.deleteRadiusMembership({
        membership_id: membershipId,
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["radius-memberships"] })
      showSuccessToast("Membership removed.")
    },
  })

  const resetAttrForm = () => {
    setEditingAttr(null)
    setAttribute("")
    setOperator(":=")
    setValue("")
  }

  const saveAttribute = useMutation({
    mutationFn: () => {
      if (editingAttr) {
        return RadiusUsersGroupsService.updateReplyAttribute({
          attribute_id: editingAttr.id,
          radiusAttributeUpdateRequest: { attribute, operator, value },
        })
      }
      return RadiusUsersGroupsService.createReplyAttribute({
        radiusAttributeCreateRequest: {
          user_id: attrOwnerType === "user" ? user.id : null,
          group_id: attrOwnerType === "group" ? activeGroupId : null,
          attribute,
          operator,
          value,
        },
      })
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["radius-reply-attributes"] })
      showSuccessToast(
        editingAttr ? "Reply attribute updated." : "Reply attribute added.",
      )
      resetAttrForm()
    },
    onError: (err: unknown) => {
      showErrorToast(
        err instanceof Error ? err.message : "Could not save reply attribute.",
      )
    },
  })

  const deleteAttribute = useMutation({
    mutationFn: (id: string) =>
      RadiusUsersGroupsService.deleteReplyAttribute({ attribute_id: id }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["radius-reply-attributes"] })
      showSuccessToast("Reply attribute deleted.")
    },
  })

  return (
    <VStack align="stretch" gap={5}>
      {/* User Summary Header */}
      <Box p={4} borderWidth="1px" borderRadius="xl" bg="bg.panel" shadow="sm">
        <Flex justify="space-between" align="center" wrap="wrap" gap={2}>
          <HStack gap={2.5}>
            <Badge colorPalette="blue" variant="solid">
              Selected User
            </Badge>
            <Heading size="md">{user.username}</Heading>
            <Badge
              colorPalette={user.enabled ? "green" : "gray"}
              variant="subtle"
            >
              {user.enabled ? "Enabled" : "Disabled"}
            </Badge>
          </HStack>
          <Text fontSize="xs" color="fg.muted">
            {user.description || "Local RADIUS identity"}
          </Text>
        </Flex>
      </Box>

      {/* Step 2 & 3: Group Membership */}
      <Box p={5} borderWidth="1px" borderRadius="xl" bg="bg.panel" shadow="sm">
        <Flex justify="space-between" align="center" mb={3} wrap="wrap" gap={2}>
          <Box>
            <Heading size="sm">Step 2 & 3 — Group Membership</Heading>
            <Text fontSize="xs" color="fg.muted">
              Assign this local user to an existing local group or create a new
              group inline.
            </Text>
          </Box>
          <Button
            size="xs"
            variant="outline"
            colorPalette="blue"
            onClick={() => setShowNewGroup(!showNewGroup)}
          >
            <FiPlus />
            {showNewGroup ? "Close New Group" : "New Group"}
          </Button>
        </Flex>

        {showNewGroup && (
          <Box
            p={3.5}
            mb={4}
            borderWidth="1px"
            borderRadius="lg"
            bg="bg.subtle"
          >
            <Text fontSize="xs" fontWeight="bold" mb={2}>
              Create New Local Group & Assign to {user.username}
            </Text>
            <Flex gap={2} wrap="wrap">
              <Input
                size="sm"
                flex="1"
                minW="180px"
                placeholder="Group name (e.g. netops)"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
              />
              <Input
                size="sm"
                flex="1"
                minW="180px"
                placeholder="Description (optional)"
                value={newGroupDesc}
                onChange={(e) => setNewGroupDesc(e.target.value)}
              />
              <Button
                size="sm"
                colorPalette="blue"
                disabled={
                  !newGroupName.trim() || createGroupAndAssign.isPending
                }
                loading={createGroupAndAssign.isPending}
                onClick={() => createGroupAndAssign.mutate()}
              >
                Create & Assign
              </Button>
            </Flex>
          </Box>
        )}

        <Flex gap={2} wrap="wrap" align="center" mb={4}>
          <select
            value={selectedGroupId}
            onChange={(e) => setSelectedGroupId(e.target.value)}
            style={{
              flex: 1,
              minWidth: "200px",
              padding: "8px 10px",
              borderRadius: "6px",
              border: "1px solid var(--chakra-colors-border-emphasized)",
              background: "transparent",
              fontSize: "14px",
            }}
          >
            <option value="">Select existing local group...</option>
            {availableGroups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            colorPalette="blue"
            disabled={!selectedGroupId || assignMembership.isPending}
            loading={assignMembership.isPending}
            onClick={() => assignMembership.mutate(selectedGroupId)}
          >
            Assign to Group
          </Button>
        </Flex>

        {userMemberships.length === 0 ? (
          <Text fontSize="xs" color="fg.muted">
            Not a member of any local RADIUS group yet.
          </Text>
        ) : (
          <Flex gap={2} wrap="wrap">
            {userMemberships.map((m) => {
              const g = groups.find((grp) => grp.id === m.group_id)
              return (
                <Badge
                  key={m.id}
                  colorPalette="blue"
                  variant="subtle"
                  size="md"
                  px={2.5}
                  py={1}
                  display="inline-flex"
                  alignItems="center"
                  gap={2}
                >
                  {g?.name ?? m.group_id}
                  <button
                    type="button"
                    aria-label={`Remove from ${g?.name ?? "group"}`}
                    style={{
                      cursor: "pointer",
                      color: "var(--chakra-colors-red-500)",
                      background: "transparent",
                      border: "none",
                      padding: 0,
                      lineHeight: 1,
                    }}
                    onClick={() => removeMembership.mutate(m.id)}
                  >
                    ×
                  </button>
                </Badge>
              )
            })}
          </Flex>
        )}
      </Box>

      {/* Step 4: Local Reply Attributes */}
      <Box p={5} borderWidth="1px" borderRadius="xl" bg="bg.panel" shadow="sm">
        <Flex justify="space-between" align="center" mb={3} wrap="wrap" gap={2}>
          <Box>
            <Heading size="sm">Step 4 — Local Reply Attributes</Heading>
            <Text fontSize="xs" color="fg.muted">
              Configure RADIUS reply attributes returned for this local user or
              one of their local groups.
            </Text>
          </Box>
          <HStack gap={1}>
            <Button
              size="xs"
              variant={attrOwnerType === "user" ? "solid" : "outline"}
              colorPalette="teal"
              onClick={() => {
                setAttrOwnerType("user")
                resetAttrForm()
              }}
            >
              For User ({user.username})
            </Button>
            <Button
              size="xs"
              variant={attrOwnerType === "group" ? "solid" : "outline"}
              colorPalette="blue"
              disabled={groups.length === 0}
              onClick={() => {
                setAttrOwnerType("group")
                resetAttrForm()
              }}
            >
              For Local Group
            </Button>
          </HStack>
        </Flex>

        {attrOwnerType === "group" && (
          <Box mb={3}>
            <Text fontSize="xs" fontWeight="medium" mb={1}>
              Target Local Group
            </Text>
            <select
              value={activeGroupId}
              onChange={(e) => {
                setAttrGroupId(e.target.value)
                resetAttrForm()
              }}
              style={{
                width: "100%",
                padding: "8px 10px",
                borderRadius: "6px",
                border: "1px solid var(--chakra-colors-border-emphasized)",
                background: "transparent",
                fontSize: "14px",
              }}
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                  {assignedGroupIds.has(g.id) ? " (assigned)" : ""}
                </option>
              ))}
            </select>
          </Box>
        )}

        {/* Quick presets */}
        <Flex gap={1.5} wrap="wrap" mb={3} align="center">
          <Text fontSize="2xs" color="fg.subtle" fontWeight="semibold">
            Presets:
          </Text>
          {COMMON_REPLY_ATTRIBUTES.map((preset) => (
            <Button
              key={preset.attribute}
              size="2xs"
              variant="outline"
              onClick={() => {
                setAttribute(preset.attribute)
                setOperator(preset.operator)
                if (!value) setValue(preset.example)
              }}
            >
              {preset.attribute}
            </Button>
          ))}
        </Flex>

        <Flex gap={2} wrap="wrap" align="end" mb={3}>
          <Box flex="2" minW="160px">
            <Text fontSize="xs" mb={1}>
              Attribute
            </Text>
            <Input
              size="sm"
              placeholder="e.g. Service-Type"
              value={attribute}
              onChange={(e) => setAttribute(e.target.value)}
            />
          </Box>
          <Box w="84px">
            <Text fontSize="xs" mb={1}>
              Op
            </Text>
            <Input
              size="sm"
              maxLength={2}
              value={operator}
              onChange={(e) => setOperator(e.target.value)}
            />
          </Box>
          <Box flex="2" minW="160px">
            <Text fontSize="xs" mb={1}>
              Value
            </Text>
            <Input
              size="sm"
              placeholder="Attribute value"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </Box>
          <Button
            size="sm"
            colorPalette="teal"
            disabled={
              !attribute.trim() ||
              !operator.trim() ||
              !value.trim() ||
              (attrOwnerType === "group" && !activeGroupId) ||
              saveAttribute.isPending
            }
            loading={saveAttribute.isPending}
            onClick={() => saveAttribute.mutate()}
          >
            {editingAttr ? "Update" : "Add Attribute"}
          </Button>
          {editingAttr && (
            <Button size="sm" variant="outline" onClick={resetAttrForm}>
              Cancel
            </Button>
          )}
        </Flex>

        {targetReplyAttrs.length === 0 ? (
          <Text fontSize="xs" color="fg.muted">
            No reply attributes configured for this{" "}
            {attrOwnerType === "user" ? "user" : "group"}.
          </Text>
        ) : (
          <VStack align="stretch" gap={2}>
            {targetReplyAttrs.map((item) => (
              <Flex
                key={item.id}
                justify="space-between"
                align="center"
                p={2.5}
                borderWidth="1px"
                borderRadius="md"
                bg="bg.subtle"
                gap={2}
                wrap="wrap"
              >
                <Text fontSize="xs" fontFamily="mono" fontWeight="semibold">
                  {item.attribute} {item.operator} "{item.value}"
                </Text>
                <HStack gap={1.5}>
                  <Button
                    size="2xs"
                    variant="outline"
                    onClick={() => {
                      setEditingAttr(item)
                      setAttribute(item.attribute)
                      setOperator(item.operator)
                      setValue(item.value)
                    }}
                  >
                    <FiEdit2 />
                  </Button>
                  <Button
                    size="2xs"
                    colorPalette="red"
                    variant="outline"
                    onClick={() => deleteAttribute.mutate(item.id)}
                  >
                    <FiTrash2 />
                  </Button>
                </HStack>
              </Flex>
            ))}
          </VStack>
        )}
      </Box>
    </VStack>
  )
}

// ─── Unified Local Users Tab ──────────────────────────────────────────────────

function LocalUsersWorkspace({
  users,
  groups,
  memberships,
  replyAttributes,
  isLoading,
}: {
  users: LocalRadiusUser[]
  groups: RadiusGroupItem[]
  memberships: RadiusMembershipItem[]
  replyAttributes: LocalAttributeItem[]
  isLoading: boolean
}) {
  const client = useQueryClient()
  const { showSuccessToast, showErrorToast } = useCustomToast()

  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<LocalRadiusUser | null>(null)
  const [selectedUserId, setSelectedUserId] = useState<string>("")
  const [search, setSearch] = useState("")

  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [description, setDescription] = useState("")
  const [enabled, setEnabled] = useState(true)

  const filteredUsers = search.trim()
    ? users.filter(
        (u) =>
          u.username.toLowerCase().includes(search.toLowerCase()) ||
          (u.description ?? "").toLowerCase().includes(search.toLowerCase()),
      )
    : users

  const selectedUser =
    users.find((u) => u.id === selectedUserId) ?? filteredUsers[0] ?? null

  const resetForm = () => {
    setEditing(null)
    setUsername("")
    setPassword("")
    setDescription("")
    setEnabled(true)
    setShowForm(false)
  }

  const createUser = useMutation({
    mutationFn: () =>
      RadiusUsersGroupsService.createRadiusUser({
        radiusUserCreateRequest: { username, password, description, enabled },
      }),
    onSuccess: async (created: any) => {
      await client.invalidateQueries({ queryKey: ["radius-users"] })
      await client.invalidateQueries({
        queryKey: ["config_count_radius_users"],
      })
      await client.invalidateQueries({ queryKey: ["protocol_sync_status"] })
      await client.invalidateQueries({ queryKey: ["radius_service_status"] })
      if (created?.id) setSelectedUserId(created.id)
      showSuccessToast(
        "Local RADIUS user created and synchronized. Configure groups & reply attributes on the right.",
      )
      resetForm()
    },
    onError: (err: unknown) => {
      client.invalidateQueries({ queryKey: ["protocol_sync_status"] })
      showErrorToast(extractErrorMessage(err))
    },
  })

  const updateUser = useMutation({
    mutationFn: () => {
      if (!editing) throw new Error("No user selected")
      return RadiusUsersGroupsService.updateRadiusUser({
        user_id: editing.id,
        radiusUserUpdateRequest: {
          username,
          description,
          enabled,
          ...(password ? { password } : {}),
        },
      })
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["radius-users"] })
      await client.invalidateQueries({ queryKey: ["protocol_sync_status"] })
      await client.invalidateQueries({ queryKey: ["radius_service_status"] })
      showSuccessToast("Local RADIUS user updated and synchronized.")
      resetForm()
    },
    onError: (err: unknown) => {
      client.invalidateQueries({ queryKey: ["protocol_sync_status"] })
      showErrorToast(extractErrorMessage(err))
    },
  })

  const toggleUser = useMutation({
    mutationFn: (user: LocalRadiusUser) =>
      RadiusUsersGroupsService.updateRadiusUser({
        user_id: user.id,
        radiusUserUpdateRequest: { enabled: !user.enabled },
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["radius-users"] })
      await client.invalidateQueries({ queryKey: ["protocol_sync_status"] })
      await client.invalidateQueries({ queryKey: ["radius_service_status"] })
    },
    onError: (err: unknown) => {
      client.invalidateQueries({ queryKey: ["protocol_sync_status"] })
      showErrorToast(extractErrorMessage(err))
    },
  })

  const deleteUser = useMutation({
    mutationFn: (id: string) =>
      RadiusUsersGroupsService.deleteRadiusUser({ user_id: id }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["radius-users"] })
      await client.invalidateQueries({ queryKey: ["radius-memberships"] })
      await client.invalidateQueries({ queryKey: ["radius-reply-attributes"] })
      await client.invalidateQueries({
        queryKey: ["config_count_radius_users"],
      })
      await client.invalidateQueries({ queryKey: ["protocol_sync_status"] })
      await client.invalidateQueries({ queryKey: ["radius_service_status"] })
      showSuccessToast("Local RADIUS user deleted and synchronized.")
    },
    onError: (err: unknown) => {
      client.invalidateQueries({ queryKey: ["protocol_sync_status"] })
      showErrorToast(extractErrorMessage(err))
    },
  })

  const startEdit = (user: LocalRadiusUser) => {
    setEditing(user)
    setUsername(user.username)
    setPassword("")
    setDescription(user.description ?? "")
    setEnabled(user.enabled)
    setShowForm(true)
  }

  return (
    <Grid templateColumns={{ base: "1fr", xl: "5fr 7fr" }} gap={6} pt={3}>
      {/* Left: Step 1 Users List & Create/Edit */}
      <GridItem>
        <Box
          borderWidth="1px"
          borderRadius="xl"
          p={4}
          bg="bg.panel"
          shadow="sm"
        >
          <Flex
            justify="space-between"
            align="center"
            mb={3}
            wrap="wrap"
            gap={2}
          >
            <Box>
              <Heading size="sm">Step 1 — Local RADIUS Users</Heading>
              <Text fontSize="xs" color="fg.muted">
                Select a user to manage memberships & reply attributes.
              </Text>
            </Box>
            <Button
              size="sm"
              colorPalette="teal"
              onClick={() => {
                if (showForm && !editing) {
                  resetForm()
                } else {
                  setEditing(null)
                  setUsername("")
                  setPassword("")
                  setDescription("")
                  setEnabled(true)
                  setShowForm(true)
                }
              }}
            >
              <FiUserPlus />
              Add Local User
            </Button>
          </Flex>

          {showForm && (
            <Box
              borderWidth="1px"
              borderRadius="lg"
              p={4}
              mb={4}
              bg="bg.subtle"
            >
              <Heading size="xs" mb={3}>
                {editing
                  ? `Edit User: ${editing.username}`
                  : "Create Local User"}
              </Heading>
              <Input
                size="sm"
                placeholder="Username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                mb={2}
              />
              <Input
                size="sm"
                placeholder={
                  editing
                    ? "New password (leave blank to keep current)"
                    : "Password"
                }
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                mb={2}
              />
              <Textarea
                size="sm"
                placeholder="Description (optional)"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                mb={2}
              />
              <Flex align="center" gap={2} mb={3}>
                <input
                  id="local-radius-user-enabled"
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                />
                <label htmlFor="local-radius-user-enabled">
                  <Text fontSize="sm">Enabled</Text>
                </label>
              </Flex>
              <HStack gap={2}>
                <Button
                  size="sm"
                  colorPalette="blue"
                  disabled={
                    !username.trim() ||
                    (!editing && !password) ||
                    createUser.isPending ||
                    updateUser.isPending
                  }
                  loading={createUser.isPending || updateUser.isPending}
                  onClick={() =>
                    editing ? updateUser.mutate() : createUser.mutate()
                  }
                >
                  {editing ? "Update User" : "Create User"}
                </Button>
                <Button size="sm" variant="outline" onClick={resetForm}>
                  Cancel
                </Button>
              </HStack>
            </Box>
          )}

          <Box mb={3}>
            <SearchBox
              initialValue={search}
              onSearch={setSearch}
              placeholder="Search local RADIUS users..."
            />
          </Box>

          {isLoading ? (
            <Flex justify="center" py={6}>
              <Spinner />
            </Flex>
          ) : filteredUsers.length === 0 ? (
            <Text color="fg.muted" fontSize="sm" py={4} textAlign="center">
              No local RADIUS users found. Click "Add Local User" to create one.
            </Text>
          ) : (
            <VStack align="stretch" gap={2}>
              {filteredUsers.map((user) => {
                const userGroups = memberships
                  .filter((m) => m.user_id === user.id)
                  .map((m) => groups.find((g) => g.id === m.group_id)?.name)
                  .filter(Boolean)
                const attrCount = replyAttributes.filter(
                  (a) => a.user_id === user.id,
                ).length
                const isSelected = selectedUser?.id === user.id

                return (
                  <Box
                    key={user.id}
                    p={3}
                    borderWidth="1px"
                    borderRadius="lg"
                    borderColor={isSelected ? "teal.500" : "border.subtle"}
                    bg={isSelected ? "teal.50" : "transparent"}
                    _dark={{
                      bg: isSelected ? "rgba(0,150,136,0.12)" : "transparent",
                    }}
                    cursor="pointer"
                    onClick={() => setSelectedUserId(user.id)}
                  >
                    <Flex
                      justify="space-between"
                      align="flex-start"
                      gap={2}
                      wrap="wrap"
                    >
                      <Box minW={0} flex="1">
                        <HStack gap={2} wrap="wrap">
                          <Text fontWeight="bold" fontSize="sm">
                            {user.username}
                          </Text>
                          <Badge
                            size="xs"
                            colorPalette={user.enabled ? "green" : "gray"}
                          >
                            {user.enabled ? "Enabled" : "Disabled"}
                          </Badge>
                          <Badge
                            size="xs"
                            colorPalette="teal"
                            variant="outline"
                          >
                            {attrCount} reply attr
                          </Badge>
                        </HStack>
                        {user.description && (
                          <Text fontSize="xs" color="fg.muted" mt={0.5}>
                            {user.description}
                          </Text>
                        )}
                        {userGroups.length > 0 && (
                          <Flex gap={1} wrap="wrap" mt={1.5}>
                            {userGroups.map((gName) => (
                              <Badge
                                key={gName}
                                size="xs"
                                colorPalette="blue"
                                variant="subtle"
                              >
                                {gName}
                              </Badge>
                            ))}
                          </Flex>
                        )}
                      </Box>

                      <HStack gap={1} onClick={(e) => e.stopPropagation()}>
                        <Button
                          size="2xs"
                          variant="outline"
                          onClick={() => startEdit(user)}
                        >
                          Edit
                        </Button>
                        <Button
                          size="2xs"
                          variant="outline"
                          onClick={() => toggleUser.mutate(user)}
                        >
                          {user.enabled ? "Disable" : "Enable"}
                        </Button>
                        <Button
                          size="2xs"
                          colorPalette="red"
                          variant="outline"
                          onClick={() => {
                            if (
                              window.confirm(
                                `Delete local RADIUS user ${user.username}?`,
                              )
                            ) {
                              deleteUser.mutate(user.id)
                            }
                          }}
                        >
                          Delete
                        </Button>
                      </HStack>
                    </Flex>
                  </Box>
                )
              })}
            </VStack>
          )}
        </Box>
      </GridItem>

      {/* Right: Steps 2-4 Membership + Reply Attributes for selected user */}
      <GridItem>
        {selectedUser ? (
          <UserPolicyInspector
            user={selectedUser}
            groups={groups}
            memberships={memberships}
            replyAttributes={replyAttributes}
          />
        ) : (
          <Box
            p={8}
            borderWidth="1px"
            borderRadius="xl"
            bg="bg.panel"
            textAlign="center"
          >
            <FiUsers size={28} style={{ margin: "0 auto 8px" }} />
            <Heading size="sm" mb={1}>
              Select or Create a Local User
            </Heading>
            <Text fontSize="sm" color="fg.muted">
              Create a local RADIUS user on the left to assign group memberships
              and configure reply attributes here.
            </Text>
          </Box>
        )}
      </GridItem>
    </Grid>
  )
}

// ─── Dedicated Memberships Tab ────────────────────────────────────────────────

function MembershipsTab({
  users,
  groups,
  memberships,
}: {
  users: LocalRadiusUser[]
  groups: RadiusGroupItem[]
  memberships: RadiusMembershipItem[]
}) {
  const client = useQueryClient()
  const { showSuccessToast, showErrorToast } = useCustomToast()
  const [userId, setUserId] = useState("")
  const [groupId, setGroupId] = useState("")

  const createMembership = useMutation({
    mutationFn: () =>
      RadiusUsersGroupsService.createRadiusMembership({
        radiusMembershipCreateRequest: { user_id: userId, group_id: groupId },
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["radius-memberships"] })
      setUserId("")
      setGroupId("")
      showSuccessToast("Membership created.")
    },
    onError: (err: unknown) => {
      showErrorToast(
        err instanceof Error ? err.message : "Could not create membership.",
      )
    },
  })

  const deleteMembership = useMutation({
    mutationFn: (id: string) =>
      RadiusUsersGroupsService.deleteRadiusMembership({ membership_id: id }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["radius-memberships"] })
      showSuccessToast("Membership removed.")
    },
  })

  return (
    <Box pt={3}>
      <Box borderWidth="1px" borderRadius="xl" p={4} mb={5} bg="bg.panel">
        <Heading size="sm" mb={3}>
          Assign Local User to Local Group
        </Heading>
        <Flex gap={3} wrap="wrap" align="end">
          <Box minW="220px" flex="1">
            <Text fontSize="xs" mb={1}>
              Local User
            </Text>
            <select
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              style={{
                width: "100%",
                padding: "9px",
                borderRadius: "6px",
                border: "1px solid var(--chakra-colors-border-emphasized)",
                background: "transparent",
              }}
            >
              <option value="">Select user</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.username}
                </option>
              ))}
            </select>
          </Box>
          <Box minW="220px" flex="1">
            <Text fontSize="xs" mb={1}>
              Local Group
            </Text>
            <select
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
              style={{
                width: "100%",
                padding: "9px",
                borderRadius: "6px",
                border: "1px solid var(--chakra-colors-border-emphasized)",
                background: "transparent",
              }}
            >
              <option value="">Select group</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </Box>
          <Button
            colorPalette="blue"
            disabled={!userId || !groupId || createMembership.isPending}
            loading={createMembership.isPending}
            onClick={() => createMembership.mutate()}
          >
            Add Membership
          </Button>
        </Flex>
      </Box>

      {memberships.length === 0 ? (
        <Text color="fg.muted" fontSize="sm">
          No local user-to-group memberships configured.
        </Text>
      ) : (
        <VStack align="stretch" gap={2}>
          {memberships.map((m) => {
            const user = users.find((u) => u.id === m.user_id)
            const group = groups.find((g) => g.id === m.group_id)
            return (
              <Flex
                key={m.id}
                borderWidth="1px"
                borderRadius="lg"
                p={3}
                bg="bg.panel"
                align="center"
                justify="space-between"
                gap={3}
                wrap="wrap"
              >
                <HStack gap={2}>
                  <Text fontWeight="semibold" fontSize="sm">
                    {user?.username ?? m.user_id}
                  </Text>
                  <Text fontSize="xs" color="fg.muted">
                    →
                  </Text>
                  <Badge colorPalette="blue" variant="subtle">
                    {group?.name ?? m.group_id}
                  </Badge>
                </HStack>
                <Button
                  size="xs"
                  colorPalette="red"
                  variant="outline"
                  onClick={() => deleteMembership.mutate(m.id)}
                >
                  Remove
                </Button>
              </Flex>
            )
          })}
        </VStack>
      )}
    </Box>
  )
}

// ─── Dedicated Local Reply Attributes Tab ─────────────────────────────────────

function LocalReplyAttributesTab({
  users,
  groups,
  replyAttributes,
}: {
  users: LocalRadiusUser[]
  groups: RadiusGroupItem[]
  replyAttributes: LocalAttributeItem[]
}) {
  const client = useQueryClient()
  const { showSuccessToast, showErrorToast } = useCustomToast()
  const [ownerType, setOwnerType] = useState<"user" | "group">("user")
  const [ownerId, setOwnerId] = useState("")
  const [attribute, setAttribute] = useState("")
  const [operator, setOperator] = useState(":=")
  const [value, setValue] = useState("")
  const [editing, setEditing] = useState<LocalAttributeItem | null>(null)

  const resetForm = () => {
    setEditing(null)
    setOwnerType("user")
    setOwnerId("")
    setAttribute("")
    setOperator(":=")
    setValue("")
  }

  const createAttr = useMutation({
    mutationFn: () =>
      RadiusUsersGroupsService.createReplyAttribute({
        radiusAttributeCreateRequest: {
          user_id: ownerType === "user" ? ownerId : null,
          group_id: ownerType === "group" ? ownerId : null,
          attribute,
          operator,
          value,
        },
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["radius-reply-attributes"] })
      showSuccessToast("Reply attribute created.")
      resetForm()
    },
    onError: (err: unknown) => {
      showErrorToast(
        err instanceof Error ? err.message : "Could not create attribute.",
      )
    },
  })

  const updateAttr = useMutation({
    mutationFn: () => {
      if (!editing) throw new Error("No attribute selected")
      return RadiusUsersGroupsService.updateReplyAttribute({
        attribute_id: editing.id,
        radiusAttributeUpdateRequest: { attribute, operator, value },
      })
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["radius-reply-attributes"] })
      showSuccessToast("Reply attribute updated.")
      resetForm()
    },
    onError: (err: unknown) => {
      showErrorToast(
        err instanceof Error ? err.message : "Could not update attribute.",
      )
    },
  })

  const deleteAttr = useMutation({
    mutationFn: (id: string) =>
      RadiusUsersGroupsService.deleteReplyAttribute({ attribute_id: id }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["radius-reply-attributes"] })
      showSuccessToast("Reply attribute deleted.")
    },
  })

  const ownerLabel = (item: LocalAttributeItem) => {
    if (item.user_id) {
      return `User: ${users.find((u) => u.id === item.user_id)?.username ?? item.user_id}`
    }
    return `Group: ${groups.find((g) => g.id === item.group_id)?.name ?? item.group_id}`
  }

  return (
    <Box pt={3}>
      <Box borderWidth="1px" borderRadius="xl" p={4} mb={5} bg="bg.panel">
        <Heading size="sm" mb={3}>
          {editing ? "Edit Local Reply Attribute" : "Add Local Reply Attribute"}
        </Heading>
        <Flex gap={3} wrap="wrap" align="end">
          <Box minW="140px" flex="1">
            <Text fontSize="xs" mb={1}>
              Owner Type
            </Text>
            <select
              value={ownerType}
              disabled={!!editing}
              onChange={(e) => {
                setOwnerType(e.target.value as "user" | "group")
                setOwnerId("")
              }}
              style={{
                width: "100%",
                padding: "9px",
                borderRadius: "6px",
                border: "1px solid var(--chakra-colors-border-emphasized)",
                background: "transparent",
              }}
            >
              <option value="user">Local User</option>
              <option value="group">Local Group</option>
            </select>
          </Box>
          <Box minW="190px" flex="1">
            <Text fontSize="xs" mb={1}>
              {ownerType === "user" ? "Local User" : "Local Group"}
            </Text>
            <select
              value={ownerId}
              disabled={!!editing}
              onChange={(e) => setOwnerId(e.target.value)}
              style={{
                width: "100%",
                padding: "9px",
                borderRadius: "6px",
                border: "1px solid var(--chakra-colors-border-emphasized)",
                background: "transparent",
              }}
            >
              <option value="">Select {ownerType}</option>
              {(ownerType === "user" ? users : groups).map((item) => (
                <option key={item.id} value={item.id}>
                  {"username" in item ? item.username : item.name}
                </option>
              ))}
            </select>
          </Box>
          <Box minW="160px" flex="1">
            <Text fontSize="xs" mb={1}>
              Attribute
            </Text>
            <Input
              size="sm"
              value={attribute}
              onChange={(e) => setAttribute(e.target.value)}
              placeholder="e.g. Reply-Message"
            />
          </Box>
          <Box w="84px">
            <Text fontSize="xs" mb={1}>
              Operator
            </Text>
            <Input
              size="sm"
              maxLength={2}
              value={operator}
              onChange={(e) => setOperator(e.target.value)}
            />
          </Box>
          <Box minW="160px" flex="1">
            <Text fontSize="xs" mb={1}>
              Value
            </Text>
            <Input
              size="sm"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="Attribute value"
            />
          </Box>
        </Flex>
        <HStack gap={2} mt={3}>
          <Button
            size="sm"
            colorPalette="teal"
            disabled={
              !attribute.trim() ||
              !operator.trim() ||
              !value.trim() ||
              (!editing && !ownerId) ||
              createAttr.isPending ||
              updateAttr.isPending
            }
            loading={createAttr.isPending || updateAttr.isPending}
            onClick={() =>
              editing ? updateAttr.mutate() : createAttr.mutate()
            }
          >
            {editing ? "Save Changes" : "Add Reply Attribute"}
          </Button>
          {editing && (
            <Button size="sm" variant="outline" onClick={resetForm}>
              Cancel
            </Button>
          )}
        </HStack>
      </Box>

      {replyAttributes.length === 0 ? (
        <Text color="fg.muted" fontSize="sm">
          No local reply attributes configured yet.
        </Text>
      ) : (
        <VStack align="stretch" gap={2}>
          {replyAttributes.map((item) => (
            <Flex
              key={item.id}
              borderWidth="1px"
              borderRadius="lg"
              p={3}
              bg="bg.panel"
              justify="space-between"
              align="center"
              gap={3}
              wrap="wrap"
            >
              <Box>
                <Text fontWeight="semibold" fontSize="sm" fontFamily="mono">
                  {item.attribute} {item.operator} {item.value}
                </Text>
                <Text fontSize="xs" color="fg.muted">
                  {ownerLabel(item)}
                </Text>
              </Box>
              <HStack gap={2}>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setEditing(item)
                    setOwnerType(item.user_id ? "user" : "group")
                    setOwnerId(item.user_id ?? item.group_id ?? "")
                    setAttribute(item.attribute)
                    setOperator(item.operator)
                    setValue(item.value)
                  }}
                >
                  Edit
                </Button>
                <Button
                  size="xs"
                  colorPalette="red"
                  variant="outline"
                  onClick={() => deleteAttr.mutate(item.id)}
                >
                  Delete
                </Button>
              </HStack>
            </Flex>
          ))}
        </VStack>
      )}
    </Box>
  )
}

// ─── Main Page ────────────────────────────────────────────────────────────────

function RadiusLocalUsersPage() {
  const client = useQueryClient()
  const { showSuccessToast, showErrorToast } = useCustomToast()
  const [tab, setTab] = useState("workflow")
  const [validationResult, setValidationResult] = useState<{
    valid: boolean
    message: string
  } | null>(null)

  const usersQuery = useQuery({
    queryKey: ["radius-users"],
    queryFn: () => RadiusUsersGroupsService.readRadiusUsers({ limit: 500 }),
  })

  const groupsQuery = useQuery({
    queryKey: ["radius-groups"],
    queryFn: () => RadiusUsersGroupsService.readRadiusGroups({ limit: 500 }),
  })

  const membershipsQuery = useQuery({
    queryKey: ["radius-memberships"],
    queryFn: () => RadiusUsersGroupsService.readRadiusMemberships({}),
  })

  const replyAttrsQuery = useQuery({
    queryKey: ["radius-reply-attributes"],
    queryFn: () => RadiusUsersGroupsService.readReplyAttributes({}),
  })

  const serviceStatusQuery = useQuery({
    queryKey: ["radius_service_status"],
    queryFn: () => RadiusServiceApi.readStatus(),
    retry: false,
  })

  const validateMutation = useMutation({
    mutationFn: () => RadiusServiceApi.validate(),
    onSuccess: (res) => {
      setValidationResult({
        valid: res.valid,
        message: res.error || res.output || "Validation complete.",
      })
    },
    onError: (err: unknown) => {
      showErrorToast(
        err instanceof Error ? err.message : "RADIUS validation failed.",
      )
    },
  })

  const reloadMutation = useMutation({
    mutationFn: () => RadiusServiceApi.reload(),
    onSuccess: (res) => {
      showSuccessToast(res.message || "RADIUS configuration saved and applied.")
      setValidationResult(null)
      client.invalidateQueries({ queryKey: ["radius_service_status"] })
    },
    onError: (err: unknown) => {
      showErrorToast(
        err instanceof Error ? err.message : "Failed to apply RADIUS config.",
      )
    },
  })

  const users = normalizeList<LocalRadiusUser>(usersQuery.data)
  const groups = normalizeList<RadiusGroupItem>(groupsQuery.data)
  const memberships = normalizeList<RadiusMembershipItem>(membershipsQuery.data)
  const replyAttributes = normalizeList<LocalAttributeItem>(
    replyAttrsQuery.data,
  )

  const applyConfig = () => {
    if (
      window.confirm(
        "Apply saved local RADIUS users, groups, memberships, and reply attributes to FreeRADIUS and reload the service?",
      )
    ) {
      reloadMutation.mutate()
    }
  }

  return (
    <Container maxW="full" pb={8}>
      <Flex justify="space-between" align="flex-start" wrap="wrap" gap={4}>
        <PageHeader
          title="RADIUS Local Users & Policies"
          description="Create local RADIUS users, manage local groups, assign memberships, configure local reply attributes, and apply the configuration."
          icon={FiUsers}
        />

        {/* Step 5: Save & Apply Configuration */}
        <HStack gap={2} pt={{ base: 0, md: 6 }} wrap="wrap">
          {serviceStatusQuery.data && (
            <Badge
              colorPalette={serviceStatusQuery.data.running ? "green" : "red"}
              variant="subtle"
              size="md"
            >
              FreeRADIUS:{" "}
              {serviceStatusQuery.data.running ? "Running" : "Stopped"}
            </Badge>
          )}
          <Button
            size="sm"
            variant="outline"
            colorPalette="blue"
            loading={validateMutation.isPending}
            onClick={() => validateMutation.mutate()}
          >
            <FiShield />
            Validate Config
          </Button>
          <Button
            size="sm"
            colorPalette="green"
            loading={reloadMutation.isPending}
            onClick={applyConfig}
          >
            <FiCheckCircle />
            Save & Apply RADIUS Config
          </Button>
        </HStack>
      </Flex>

      <Box mt={4}>
        <ProtocolSyncBanner protocol="radius" compact />
      </Box>

      <Alert.Root status="info" mt={4} borderRadius="lg" variant="subtle">
        <Alert.Indicator />
        <Alert.Content>
          <Alert.Title fontSize="sm">
            Local RADIUS Database (Distinct from LDAP)
          </Alert.Title>
          <Alert.Description fontSize="xs">
            Users and groups managed here are local RADIUS database entries. For
            directory-backed LDAP group policies, use{" "}
            <Link
              to={"/radius/reply_attributes" as any}
              style={{ textDecoration: "underline" }}
            >
              Config → Reply Attributes
            </Link>
            .
          </Alert.Description>
        </Alert.Content>
      </Alert.Root>

      {validationResult && (
        <Alert.Root
          status={validationResult.valid ? "success" : "error"}
          mt={3}
          borderRadius="lg"
        >
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title fontSize="sm">
              {validationResult.valid
                ? "RADIUS Configuration Valid"
                : "RADIUS Configuration Invalid"}
            </Alert.Title>
            <Alert.Description fontSize="xs" whiteSpace="pre-wrap">
              {validationResult.message}
            </Alert.Description>
          </Alert.Content>
        </Alert.Root>
      )}

      <Tabs.Root
        value={tab}
        onValueChange={({ value }) => setTab(value)}
        mt={5}
        variant="enclosed"
      >
        <Tabs.List>
          <Tabs.Trigger value="workflow" gap={1.5}>
            <FiUserPlus />
            Users & Guided Setup ({users.length})
          </Tabs.Trigger>
          <Tabs.Trigger value="groups" gap={1.5}>
            <FiUsers />
            Local Groups ({groups.length})
          </Tabs.Trigger>
          <Tabs.Trigger value="memberships" gap={1.5}>
            Memberships ({memberships.length})
          </Tabs.Trigger>
          <Tabs.Trigger value="attributes" gap={1.5}>
            <FiKey />
            Local Reply Attributes ({replyAttributes.length})
          </Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="workflow">
          <LocalUsersWorkspace
            users={users}
            groups={groups}
            memberships={memberships}
            replyAttributes={replyAttributes}
            isLoading={usersQuery.isLoading}
          />
        </Tabs.Content>

        <Tabs.Content value="groups">
          <Box pt={2}>
            <RadiusGroupsSection />
          </Box>
        </Tabs.Content>

        <Tabs.Content value="memberships">
          <MembershipsTab
            users={users}
            groups={groups}
            memberships={memberships}
          />
        </Tabs.Content>

        <Tabs.Content value="attributes">
          <LocalReplyAttributesTab
            users={users}
            groups={groups}
            replyAttributes={replyAttributes}
          />
        </Tabs.Content>
      </Tabs.Root>
    </Container>
  )
}
