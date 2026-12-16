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

function formatDuration(seconds?: number) {
  const value = Math.max(0, seconds ?? 0)
  const hours = Math.floor(value / 3600)
  const minutes = Math.floor((value % 3600) / 60)
  const remaining = value % 60
  return `${hours}h ${minutes}m ${remaining}s`
}

function formatBytes(value?: number) {
  const bytes = Math.max(0, value ?? 0)
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export const Route = createFileRoute("/_layout/radius/accounting")({
  component: AccountingPage,
})

function AccountingPage() {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState("")

  const query = useQuery({
    queryKey: ["radius_accounting", page, search],
    queryFn: () =>
      RadiusEventsApi.readAccounting(
        (page - 1) * PAGE_SIZE,
        PAGE_SIZE,
        search.trim(),
      ),
    refetchInterval: 10000,
  })

  const records = query.data?.data ?? []
  const count = query.data?.count ?? 0
  const totalPages = Math.max(1, Math.ceil(count / PAGE_SIZE))

  return (
    <Container maxW="full" py={6}>
      <Flex justify="space-between" align="center" wrap="wrap" gap={3} mb={2}>
        <Heading size="lg">Accounting Sessions</Heading>
        <HStack>
          <Badge colorPalette="green">
            {records.filter((record) => record.status !== "stop").length} active
            on this page
          </Badge>
          <Badge colorPalette="blue">{count} records</Badge>
        </HStack>
      </Flex>

      <Text color="fg.muted" mb={5}>
        RADIUS accounting Start, Interim and Stop records. Automatically
        refreshes every 10 seconds.
      </Text>

      <Flex gap={3} mb={4} wrap="wrap">
        <Input
          maxW="380px"
          placeholder="Search username, NAS IP or session ID..."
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
            <Text>Loading accounting records...</Text>
          </Flex>
        ) : query.isError ? (
          <Box p={6}>
            <Text color="red.500">
              Unable to load accounting records. Check backend/API connectivity
              and your login session.
            </Text>
            <Button mt={3} size="sm" onClick={() => query.refetch()}>
              Retry
            </Button>
          </Box>
        ) : records.length === 0 ? (
          <Box p={8} textAlign="center">
            <Heading size="md" mb={2}>
              No matching accounting records
            </Heading>
            <Text color="fg.muted">
              Records will appear when NAS devices send RADIUS accounting
              packets.
            </Text>
          </Box>
        ) : (
          <Table.Root size="sm" striped>
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeader>Last update</Table.ColumnHeader>
                <Table.ColumnHeader>Username</Table.ColumnHeader>
                <Table.ColumnHeader>NAS IP</Table.ColumnHeader>
                <Table.ColumnHeader>Client address</Table.ColumnHeader>
                <Table.ColumnHeader>Session ID</Table.ColumnHeader>
                <Table.ColumnHeader>Status</Table.ColumnHeader>
                <Table.ColumnHeader>Duration</Table.ColumnHeader>
                <Table.ColumnHeader>Input</Table.ColumnHeader>
                <Table.ColumnHeader>Output</Table.ColumnHeader>
                <Table.ColumnHeader>Start time</Table.ColumnHeader>
                <Table.ColumnHeader>Stop time</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {records.map((record) => (
                <Table.Row key={record.id}>
                  <Table.Cell whiteSpace="nowrap">
                    {formatDate(record.last_update)}
                  </Table.Cell>
                  <Table.Cell fontWeight="medium">{record.username}</Table.Cell>
                  <Table.Cell>{record.nas_ip}</Table.Cell>
                  <Table.Cell>
                    {record.framed_ip || record.calling_station_id || "—"}
                  </Table.Cell>
                  <Table.Cell maxW="180px" overflow="hidden">
                    <Text truncate title={record.session_id}>
                      {record.session_id}
                    </Text>
                  </Table.Cell>
                  <Table.Cell>
                    <Badge
                      colorPalette={
                        record.status === "stop"
                          ? "gray"
                          : record.status === "interim"
                            ? "blue"
                            : "green"
                      }
                    >
                      {record.status.toUpperCase()}
                    </Badge>
                  </Table.Cell>
                  <Table.Cell whiteSpace="nowrap">
                    {formatDuration(record.session_time)}
                  </Table.Cell>
                  <Table.Cell>{formatBytes(record.input_octets)}</Table.Cell>
                  <Table.Cell>{formatBytes(record.output_octets)}</Table.Cell>
                  <Table.Cell whiteSpace="nowrap">
                    {formatDate(record.start_time)}
                  </Table.Cell>
                  <Table.Cell whiteSpace="nowrap">
                    {formatDate(record.stop_time)}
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
