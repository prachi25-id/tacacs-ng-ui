import {
  Badge,
  Box,
  Button,
  Flex,
  Heading,
  HStack,
  Input,
  Spinner,
  Table,
  Text,
  Textarea,
} from "@chakra-ui/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { FiEdit2, FiPlus, FiTrash2 } from "react-icons/fi"
import { RadiusUsersGroupsService } from "@/client"
import { SearchBox } from "@/components/Common/SearchBox"
import useCustomToast from "@/hooks/useCustomToast"

export interface RadiusGroupItem {
  id: string
  name: string
  description: string | null
  enabled: boolean
}

export interface RadiusMembershipItem {
  id: string
  user_id: string
  group_id: string
}

export function normalizeList<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) return payload as T[]
  if (payload && typeof payload === "object" && "data" in payload) {
    const inner = (payload as { data?: unknown }).data
    if (Array.isArray(inner)) return inner as T[]
  }
  return []
}

export function RadiusGroupsSection({
  onSelectGroup,
  selectedGroupId,
}: {
  onSelectGroup?: (group: RadiusGroupItem) => void
  selectedGroupId?: string | null
}) {
  const client = useQueryClient()
  const { showSuccessToast, showErrorToast } = useCustomToast()
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<RadiusGroupItem | null>(null)
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [enabled, setEnabled] = useState(true)
  const [search, setSearch] = useState("")

  const groupsQuery = useQuery({
    queryKey: ["radius-groups"],
    queryFn: () => RadiusUsersGroupsService.readRadiusGroups({ limit: 500 }),
  })

  const membershipsQuery = useQuery({
    queryKey: ["radius-memberships"],
    queryFn: () => RadiusUsersGroupsService.readRadiusMemberships({}),
  })

  const allGroups = normalizeList<RadiusGroupItem>(groupsQuery.data)
  const memberships = normalizeList<RadiusMembershipItem>(membershipsQuery.data)

  const groups = search.trim()
    ? allGroups.filter(
        (g) =>
          g.name.toLowerCase().includes(search.toLowerCase()) ||
          (g.description ?? "").toLowerCase().includes(search.toLowerCase()),
      )
    : allGroups

  const resetForm = () => {
    setEditing(null)
    setName("")
    setDescription("")
    setEnabled(true)
    setShowForm(false)
  }

  const createGroup = useMutation({
    mutationFn: () =>
      RadiusUsersGroupsService.createRadiusGroup({
        radiusGroupCreateRequest: { name, description, enabled },
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["radius-groups"] })
      await client.invalidateQueries({
        queryKey: ["config_count_radius_groups"],
      })
      showSuccessToast("RADIUS group created.")
      resetForm()
    },
    onError: (err: unknown) => {
      showErrorToast(
        err instanceof Error ? err.message : "Could not create RADIUS group.",
      )
    },
  })

  const updateGroup = useMutation({
    mutationFn: () => {
      if (!editing) throw new Error("No group selected")
      return RadiusUsersGroupsService.updateRadiusGroup({
        group_id: editing.id,
        radiusGroupUpdateRequest: { name, description, enabled },
      })
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["radius-groups"] })
      showSuccessToast("RADIUS group updated.")
      resetForm()
    },
    onError: (err: unknown) => {
      showErrorToast(
        err instanceof Error ? err.message : "Could not update RADIUS group.",
      )
    },
  })

  const toggleGroup = useMutation({
    mutationFn: (group: RadiusGroupItem) =>
      RadiusUsersGroupsService.updateRadiusGroup({
        group_id: group.id,
        radiusGroupUpdateRequest: { enabled: !group.enabled },
      }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["radius-groups"] })
    },
  })

  const deleteGroup = useMutation({
    mutationFn: (id: string) =>
      RadiusUsersGroupsService.deleteRadiusGroup({ group_id: id }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["radius-groups"] })
      client.invalidateQueries({ queryKey: ["radius-memberships"] })
      client.invalidateQueries({ queryKey: ["config_count_radius_groups"] })
      showSuccessToast("RADIUS group deleted.")
    },
  })

  const startEdit = (group: RadiusGroupItem) => {
    setEditing(group)
    setName(group.name)
    setDescription(group.description ?? "")
    setEnabled(group.enabled)
    setShowForm(true)
  }

  return (
    <Box>
      <Flex
        mt={4}
        mb={4}
        justify="space-between"
        align="center"
        wrap="wrap"
        gap={3}
      >
        <Button
          colorPalette="blue"
          onClick={() => {
            if (showForm && !editing) {
              resetForm()
            } else {
              setEditing(null)
              setName("")
              setDescription("")
              setEnabled(true)
              setShowForm(true)
            }
          }}
        >
          <FiPlus />
          Add RADIUS Group
        </Button>

        <SearchBox
          initialValue={search}
          onSearch={setSearch}
          placeholder="Search RADIUS groups..."
        />
      </Flex>

      {showForm && (
        <Box
          borderWidth="1px"
          borderRadius="xl"
          p={5}
          mb={5}
          bg="bg.panel"
          shadow="sm"
        >
          <Heading size="sm" mb={3}>
            {editing ? "Edit Local RADIUS Group" : "Create Local RADIUS Group"}
          </Heading>
          <Input
            placeholder="Group name (e.g. netops-admins)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            mb={3}
          />
          <Textarea
            placeholder="Description (optional)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            mb={3}
          />
          <Flex align="center" gap={2} mb={4}>
            <input
              id="radius-group-enabled"
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <label htmlFor="radius-group-enabled">
              <Text fontSize="sm">Enabled</Text>
            </label>
          </Flex>
          <HStack gap={2}>
            <Button
              colorPalette="blue"
              disabled={
                !name.trim() || createGroup.isPending || updateGroup.isPending
              }
              loading={createGroup.isPending || updateGroup.isPending}
              onClick={() =>
                editing ? updateGroup.mutate() : createGroup.mutate()
              }
            >
              {editing ? "Update Group" : "Create Group"}
            </Button>
            <Button variant="outline" onClick={resetForm}>
              Cancel
            </Button>
          </HStack>
        </Box>
      )}

      {groupsQuery.isLoading ? (
        <Flex justify="center" py={8}>
          <Spinner />
        </Flex>
      ) : groupsQuery.isError ? (
        <Text color="red.500">
          Unable to load RADIUS groups: {String(groupsQuery.error)}
        </Text>
      ) : groups.length === 0 ? (
        <Box borderWidth="1px" borderRadius="xl" p={8} textAlign="center">
          <Text color="fg.muted">No local RADIUS groups configured.</Text>
        </Box>
      ) : (
        <Box
          borderWidth="1px"
          borderRadius="xl"
          overflowX="auto"
          bg="bg.panel"
          shadow="sm"
        >
          <Table.Root size={{ base: "sm", md: "md" }}>
            <Table.Header bg="bg.muted">
              <Table.Row>
                <Table.ColumnHeader>Group Name</Table.ColumnHeader>
                <Table.ColumnHeader>Members</Table.ColumnHeader>
                <Table.ColumnHeader>Status</Table.ColumnHeader>
                <Table.ColumnHeader>Description</Table.ColumnHeader>
                <Table.ColumnHeader textAlign="right">
                  Actions
                </Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {groups.map((group) => {
                const memberCount = memberships.filter(
                  (m) => m.group_id === group.id,
                ).length
                const isSelected = selectedGroupId === group.id
                return (
                  <Table.Row
                    key={group.id}
                    bg={isSelected ? "blue.50" : undefined}
                    _dark={{
                      bg: isSelected ? "rgba(49,130,206,0.12)" : undefined,
                    }}
                    _hover={{ bg: "bg.muted/50" }}
                    cursor={onSelectGroup ? "pointer" : undefined}
                    onClick={() => onSelectGroup?.(group)}
                  >
                    <Table.Cell fontWeight="semibold">{group.name}</Table.Cell>
                    <Table.Cell>
                      <Badge colorPalette="blue" variant="subtle" size="sm">
                        {memberCount} {memberCount === 1 ? "member" : "members"}
                      </Badge>
                    </Table.Cell>
                    <Table.Cell>
                      <Badge
                        colorPalette={group.enabled ? "green" : "gray"}
                        variant="subtle"
                        size="sm"
                      >
                        {group.enabled ? "Enabled" : "Disabled"}
                      </Badge>
                    </Table.Cell>
                    <Table.Cell color="fg.muted" maxW="sm" truncate>
                      {group.description || "—"}
                    </Table.Cell>
                    <Table.Cell textAlign="right">
                      <HStack
                        gap={2}
                        justify="flex-end"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => startEdit(group)}
                        >
                          <FiEdit2 />
                          Edit
                        </Button>
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => toggleGroup.mutate(group)}
                        >
                          {group.enabled ? "Disable" : "Enable"}
                        </Button>
                        <Button
                          size="xs"
                          colorPalette="red"
                          variant="outline"
                          onClick={() => {
                            if (window.confirm(`Delete group ${group.name}?`)) {
                              deleteGroup.mutate(group.id)
                            }
                          }}
                        >
                          <FiTrash2 />
                          Delete
                        </Button>
                      </HStack>
                    </Table.Cell>
                  </Table.Row>
                )
              })}
            </Table.Body>
          </Table.Root>
        </Box>
      )}
    </Box>
  )
}
