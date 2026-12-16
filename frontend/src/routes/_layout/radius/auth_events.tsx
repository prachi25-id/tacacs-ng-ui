import {
  Badge,
  Box,
  Button,
  Container,
  Flex,
  Heading,
  HStack,
  Input,
  Spinner,
  Table,
  Text,
} from "@chakra-ui/react"
import { useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { useState } from "react"

import { RadiusEventsApi } from "@/client/radius-events"

const PAGE_SIZE = 10

function formatDate(value?: string | null) {
  if (!value) return "—"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

export const Route = createFileRoute("/_layout/radius/auth_events")({
  component: AuthEventsPage,
})

function AuthEventsPage() {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState("")

  const query = useQuery({
    queryKey: ["radius_auth_events", page, search],
    queryFn: () =>
      RadiusEventsApi.readAuthEvents(
        (page - 1) * PAGE_SIZE,
        PAGE_SIZE,
        search.trim(),
      ),
    refetchInterval: 10000,
  })

  const events = query.data?.data ?? []
  const count = query.data?.count ?? 0
  const totalPages = Math.max(1, Math.ceil(count / PAGE_SIZE))

  return (
    <Container maxW="full" py={6}>
      <Flex justify="space-between" align="center" wrap="wrap" gap={3} mb={2}>
        <Heading size="lg">Authentication Events</Heading>
        <Badge colorPalette="blue">{count} events</Badge>
      </Flex>

      <Text color="fg.muted" mb={5}>
        RADIUS login outcomes from network devices. Automatically refreshes
        every 10 seconds.
      </Text>

      <Flex gap={3} mb={4} wrap="wrap">
        <Input
          maxW="380px"
          placeholder="Search username, NAS IP or reason..."
          value={search}
          onChange={(event) => {
            setSearch(event.target.value)
            setPage(1)
          }}
        />
        <Button
          variant="outline"
          onClick={() => query.refetch()}
          loading={query.isFetching}
        >
          Refresh
        </Button>
      </Flex>

      <Box borderWidth="1px" borderRadius="lg" overflowX="auto">
        {query.isPending ? (
          <Flex justify="center" align="center" p={10} gap={3}>
            <Spinner />
            <Text>Loading authentication events...</Text>
          </Flex>
        ) : query.isError ? (
          <Box p={6}>
            <Text color="red.500">
              Unable to load authentication events. Check backend/API
              connectivity and your login session.
            </Text>
            <Button mt={3} size="sm" onClick={() => query.refetch()}>
              Retry
            </Button>
          </Box>
        ) : events.length === 0 ? (
          <Box p={8} textAlign="center">
            <Heading size="md" mb={2}>
              No matching authentication events
            </Heading>
            <Text color="fg.muted">
              Events will appear here when the RADIUS server processes login
              requests.
            </Text>
          </Box>
        ) : (
          <Table.Root size="sm" striped>
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeader>Time</Table.ColumnHeader>
                <Table.ColumnHeader>Username</Table.ColumnHeader>
                <Table.ColumnHeader>NAS IP</Table.ColumnHeader>
                <Table.ColumnHeader>Client address</Table.ColumnHeader>
                <Table.ColumnHeader>Result</Table.ColumnHeader>
                <Table.ColumnHeader>Authentication type</Table.ColumnHeader>
                <Table.ColumnHeader>Reason / Reply</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {events.map((event) => (
                <Table.Row key={event.id}>
                  <Table.Cell whiteSpace="nowrap">
                    {formatDate(event.timestamp)}
                  </Table.Cell>
                  <Table.Cell fontWeight="medium">{event.username}</Table.Cell>
                  <Table.Cell>{event.nas_ip}</Table.Cell>
                  <Table.Cell>{event.client_ip || "—"}</Table.Cell>
                  <Table.Cell>
                    <Badge
                      colorPalette={
                        event.result.toLowerCase() === "accept"
                          ? "green"
                          : "red"
                      }
                    >
                      {event.result.toUpperCase()}
                    </Badge>
                  </Table.Cell>
                  <Table.Cell>{event.auth_type || "—"}</Table.Cell>
                  <Table.Cell maxW="260px" whiteSpace="normal">
                    {event.reason || event.reply_message || "—"}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
        )}
      </Box>

      <Flex justify="space-between" align="center" mt={4} wrap="wrap" gap={3}>
        <Text fontSize="sm" color="fg.muted">
          Showing {count === 0 ? 0 : (page - 1) * PAGE_SIZE + 1}–
          {Math.min(page * PAGE_SIZE, count)} of {count}
        </Text>
        <HStack>
          <Button
            size="sm"
            variant="outline"
            disabled={page <= 1}
            onClick={() => setPage((current) => current - 1)}
          >
            Previous
          </Button>
          <Text fontSize="sm">
            Page {page} of {totalPages}
          </Text>
          <Button
            size="sm"
            variant="outline"
            disabled={page >= totalPages}
            onClick={() => setPage((current) => current + 1)}
          >
            Next
          </Button>
        </HStack>
      </Flex>
    </Container>
  )
}
