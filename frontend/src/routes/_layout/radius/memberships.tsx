import { Box, Button, Flex, Heading, Text } from "@chakra-ui/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { useState } from "react"
import { RadiusUsersGroupsService } from "@/client"

export const Route = createFileRoute("/_layout/radius/memberships")({
  component: MembershipsPage,
})

function MembershipsPage() {
  const client = useQueryClient()
  const [userId, setUserId] = useState("")
  const [groupId, setGroupId] = useState("")

  const usersQuery = useQuery({
    queryKey: ["radius-users"],
    queryFn: () => RadiusUsersGroupsService.readRadiusUsers({ limit: 100 }),
  })
  const groupsQuery = useQuery({
    queryKey: ["radius-groups"],
    queryFn: () => RadiusUsersGroupsService.readRadiusGroups({ limit: 100 }),
  })
  const membershipsQuery = useQuery({
    queryKey: ["radius-memberships"],
    queryFn: () => RadiusUsersGroupsService.readRadiusMemberships({}),
  })

  const users = Array.isArray((usersQuery.data as any)?.data)
    ? (usersQuery.data as any).data
    : Array.isArray(usersQuery.data)
      ? (usersQuery.data as any)
      : []
  const groups = Array.isArray((groupsQuery.data as any)?.data)
    ? (groupsQuery.data as any).data
    : Array.isArray(groupsQuery.data)
      ? (groupsQuery.data as any)
      : []
  const memberships = Array.isArray(membershipsQuery.data)
    ? (membershipsQuery.data as any)
    : ((membershipsQuery.data as any)?.data ?? [])

  const createMembership = useMutation({
    mutationFn: () =>
      RadiusUsersGroupsService.createRadiusMembership({
        radiusMembershipCreateRequest: { user_id: userId, group_id: groupId },
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["radius-memberships"] })
      setUserId("")
      setGroupId("")
    },
  })

  const deleteMembership = useMutation({
    mutationFn: (id: string) =>
      RadiusUsersGroupsService.deleteRadiusMembership({ membership_id: id }),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ["radius-memberships"] }),
  })

  return (
    <Box p={6}>
      <Heading size="lg" mb={2}>
        RADIUS Memberships
      </Heading>
      <Text color="gray.500" mb={6}>
        Assign RADIUS users to groups and manage their memberships.
      </Text>

      <Box borderWidth="1px" borderRadius="lg" p={4} mb={6}>
        <Heading size="md" mb={4}>
          Add Membership
        </Heading>
        <Flex gap={3} wrap="wrap" align="end">
          <Box minW="220px" flex="1">
            <Text mb={1}>User</Text>
            <select
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              style={{
                width: "100%",
                padding: "9px",
                borderRadius: "6px",
                border: "1px solid #999",
              }}
            >
              <option value="">Select user</option>
              {users.map((u: any) => (
                <option key={u.id} value={u.id}>
                  {u.username}
                </option>
              ))}
            </select>
          </Box>
          <Box minW="220px" flex="1">
            <Text mb={1}>Group</Text>
            <select
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
              style={{
                width: "100%",
                padding: "9px",
                borderRadius: "6px",
                border: "1px solid #999",
              }}
            >
              <option value="">Select group</option>
              {groups.map((g: any) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </Box>
          <Button
            colorPalette="blue"
            disabled={!userId || !groupId || createMembership.isPending}
            onClick={() => createMembership.mutate()}
          >
            Add Membership
          </Button>
        </Flex>
        {createMembership.isError && (
          <Text color="red.500" mt={2}>
            {String(createMembership.error)}
          </Text>
        )}
      </Box>

      <Heading size="md" mb={3}>
        Current Memberships
      </Heading>
      {membershipsQuery.isLoading ? (
        <Text>Loading memberships...</Text>
      ) : memberships.length === 0 ? (
        <Text color="gray.500">No memberships found.</Text>
      ) : (
        memberships.map((m: any) => {
          const user = users.find((u: any) => u.id === m.user_id)
          const group = groups.find((g: any) => g.id === m.group_id)
          return (
            <Flex
              key={m.id}
              borderWidth="1px"
              borderRadius="md"
              p={3}
              mb={2}
              align="center"
              justify="space-between"
              gap={3}
              wrap="wrap"
            >
              <Box>
                <Text fontWeight="semibold">{user?.username ?? m.user_id}</Text>
                <Text color="gray.500" fontSize="sm">
                  Group: {group?.name ?? m.group_id}
                </Text>
              </Box>
              <Button
                size="sm"
                colorPalette="red"
                variant="outline"
                loading={deleteMembership.isPending}
                onClick={() => deleteMembership.mutate(m.id)}
              >
                Remove
              </Button>
            </Flex>
          )
        })
      )}
      {deleteMembership.isError && (
        <Text color="red.500">{String(deleteMembership.error)}</Text>
      )}
    </Box>
  )
}
