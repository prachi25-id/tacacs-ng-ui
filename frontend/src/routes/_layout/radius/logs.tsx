import {
  Badge,
  Box,
  Button,
  Center,
  Container,
  Flex,
  Heading,
  HStack,
  Input,
  Spinner,
  Table,
  Tabs,
  Text,
} from "@chakra-ui/react"
import { useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { useMemo, useState } from "react"
import { FiDownload, FiFileText, FiRefreshCw } from "react-icons/fi"
import {
  type RadiusAccountingSession,
  type RadiusAuthEvent,
  RadiusEventsApi,
} from "@/client/radius-events"
import { type RadiusLogLine, RadiusLogsApi } from "@/client/radius-logs"
import { PageHeader } from "@/components/Common/PageHeader"
import { PageSizeSelect } from "@/components/Common/PageSizeSelect"
import {
  PaginationItems,
  PaginationNextTrigger,
  PaginationPrevTrigger,
  PaginationRoot,
} from "@/components/ui/pagination"
import { extractDatePart, formatLogTimestamp } from "@/utils/dateParsing"
import { exportRowsToFile } from "@/utils/exportLogs"

export const Route = createFileRoute("/_layout/radius/logs")({
  component: RadiusLogsPage,
})

function matchesDateAndMonth(
  rawTs: string | null | undefined,
  dateFrom: string,
  dateTo: string,
  month: string,
): boolean {
  const datePart = extractDatePart(rawTs)
  if (!datePart) {
    return !dateFrom && !dateTo && !month
  }
  if (month && !datePart.startsWith(month)) return false
  if (dateFrom && datePart < dateFrom) return false
  if (dateTo && datePart > dateTo) return false
  return true
}

function formatDuration(seconds?: number): string {
  const value = Math.max(0, seconds ?? 0)
  const hours = Math.floor(value / 3600)
  const minutes = Math.floor((value % 3600) / 60)
  const remaining = value % 60
  return `${hours}h ${minutes}m ${remaining}s`
}

function formatBytes(value?: number): string {
  const bytes = Math.max(0, value ?? 0)
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

// ─── Tab 1: Device Event Logs (device-events.log) ─────────────────────────────

function DeviceEventsTab() {
  const [search, setSearch] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [month, setMonth] = useState("")
  const [activityFilter, setActivityFilter] = useState("all")
  const [resultFilter, setResultFilter] = useState("all")
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(10)

  const query = useQuery({
    queryKey: ["radius-logs", search],
    queryFn: () => RadiusLogsApi.readLogs(0, 500, search.trim()),
    refetchInterval: 10000,
  })

  const rawLogs: RadiusLogLine[] = query.data?.data ?? []

  const filtered = useMemo(() => {
    return rawLogs.filter((log) => {
      if (!matchesDateAndMonth(log.timestamp, dateFrom, dateTo, month)) {
        return false
      }
      if (activityFilter !== "all") {
        const act = log.activity.toLowerCase()
        if (activityFilter === "accounting" && !act.includes("session")) {
          return false
        }
        if (activityFilter !== "accounting" && !act.includes(activityFilter)) {
          return false
        }
      }
      if (resultFilter !== "all") {
        if (!log.result.toLowerCase().includes(resultFilter)) return false
      }
      return true
    })
  }, [rawLogs, dateFrom, dateTo, month, activityFilter, resultFilter])

  const paged = filtered.slice((page - 1) * perPage, page * perPage)

  const clearFilters = () => {
    setSearch("")
    setDateFrom("")
    setDateTo("")
    setMonth("")
    setActivityFilter("all")
    setResultFilter("all")
    setPage(1)
  }

  const handleExport = (format: "csv" | "xlsx") => {
    if (filtered.length === 0) {
      window.alert("No RADIUS device logs match the current filters.")
      return
    }
    exportRowsToFile(
      filtered.map((log) => ({
        Time: log.timestamp || "",
        Username: log.username || "",
        "Switch IP": log.nas_ip || "",
        Device: log.device_name || "",
        Activity: log.activity || "",
        Result: log.result || "",
        "Client ID": log.client_id || "",
        "Session ID": log.session_id || "",
        "Session Time": log.session_time || "",
      })),
      `radius-device-logs-${month || dateFrom || "all"}`,
      format,
      "RADIUS Device Logs",
    )
  }

  return (
    <Box pt={4}>
      <Flex gap={3} mb={4} wrap="wrap" align="end">
        <Box minW="210px" flex="1">
          <Text fontSize="xs" mb={1} color="fg.muted">
            Search
          </Text>
          <Input
            size="sm"
            placeholder="Username, switch IP, device, session..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setPage(1)
            }}
          />
        </Box>
        <Box>
          <Text fontSize="xs" mb={1} color="fg.muted">
            From Date
          </Text>
          <Input
            size="sm"
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value)
              setPage(1)
            }}
          />
        </Box>
        <Box>
          <Text fontSize="xs" mb={1} color="fg.muted">
            To Date
          </Text>
          <Input
            size="sm"
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value)
              setPage(1)
            }}
          />
        </Box>
        <Box>
          <Text fontSize="xs" mb={1} color="fg.muted">
            Month
          </Text>
          <Input
            size="sm"
            type="month"
            value={month}
            onChange={(e) => {
              setMonth(e.target.value)
              setPage(1)
            }}
          />
        </Box>
        <Box minW="150px">
          <Text fontSize="xs" mb={1} color="fg.muted">
            Event Type
          </Text>
          <select
            value={activityFilter}
            onChange={(e) => {
              setActivityFilter(e.target.value)
              setPage(1)
            }}
            style={{
              width: "100%",
              padding: "6px 8px",
              borderRadius: "6px",
              border: "1px solid var(--chakra-colors-border-emphasized)",
              background: "transparent",
              fontSize: "14px",
            }}
          >
            <option value="all">All Events</option>
            <option value="authentication">Authentication</option>
            <option value="authorization">Authorization</option>
            <option value="accounting">Accounting</option>
          </select>
        </Box>
        <Box minW="140px">
          <Text fontSize="xs" mb={1} color="fg.muted">
            Result
          </Text>
          <select
            value={resultFilter}
            onChange={(e) => {
              setResultFilter(e.target.value)
              setPage(1)
            }}
            style={{
              width: "100%",
              padding: "6px 8px",
              borderRadius: "6px",
              border: "1px solid var(--chakra-colors-border-emphasized)",
              background: "transparent",
              fontSize: "14px",
            }}
          >
            <option value="all">All Results</option>
            <option value="accepted">Accepted</option>
            <option value="rejected">Rejected</option>
            <option value="authorized">Authorized</option>
            <option value="recorded">Recorded</option>
          </select>
        </Box>
        <HStack gap={2}>
          <Button size="sm" variant="ghost" onClick={clearFilters}>
            Clear
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => query.refetch()}
            loading={query.isFetching}
          >
            <FiRefreshCw />
            Refresh
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={filtered.length === 0}
            onClick={() => handleExport("csv")}
          >
            <FiDownload />
            Export CSV
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={filtered.length === 0}
            onClick={() => handleExport("xlsx")}
          >
            <FiDownload />
            Export Excel
          </Button>
        </HStack>
      </Flex>

      {query.isLoading ? (
        <Center py={10}>
          <Spinner />
        </Center>
      ) : query.isError ? (
        <Box borderWidth="1px" borderRadius="lg" p={6}>
          <Text color="red.500">Unable to fetch RADIUS device events.</Text>
        </Box>
      ) : filtered.length === 0 ? (
        <Box borderWidth="1px" borderRadius="lg" p={6}>
          <Heading size="md" mb={2}>
            No matching device events
          </Heading>
          <Text color="fg.muted" fontSize="sm">
            No switch authentication, authorization, or accounting events match
            the selected filters.
          </Text>
        </Box>
      ) : (
        <>
          <Box
            borderWidth="1px"
            borderRadius="xl"
            overflowX="auto"
            bg="bg.panel"
            shadow="sm"
          >
            <Table.Root size="sm">
              <Table.Header bg="bg.muted">
                <Table.Row>
                  <Table.ColumnHeader>Time</Table.ColumnHeader>
                  <Table.ColumnHeader>Username</Table.ColumnHeader>
                  <Table.ColumnHeader>Switch IP</Table.ColumnHeader>
                  <Table.ColumnHeader>Device</Table.ColumnHeader>
                  <Table.ColumnHeader>Activity</Table.ColumnHeader>
                  <Table.ColumnHeader>Result</Table.ColumnHeader>
                  <Table.ColumnHeader>Client ID</Table.ColumnHeader>
                  <Table.ColumnHeader>Session Time</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {paged.map((log) => (
                  <Table.Row key={`${log.line_number}-${log.timestamp}`}>
                    <Table.Cell whiteSpace="nowrap" fontSize="xs">
                      {formatLogTimestamp(log.timestamp)}
                    </Table.Cell>
                    <Table.Cell fontWeight="medium">
                      {log.username || "-"}
                    </Table.Cell>
                    <Table.Cell
                      whiteSpace="nowrap"
                      fontFamily="mono"
                      fontSize="xs"
                    >
                      {log.nas_ip || "-"}
                    </Table.Cell>
                    <Table.Cell>{log.device_name || "-"}</Table.Cell>
                    <Table.Cell whiteSpace="nowrap">
                      <Badge variant="outline" size="sm">
                        {log.activity || "-"}
                      </Badge>
                    </Table.Cell>
                    <Table.Cell>
                      <Badge
                        colorPalette={
                          log.result === "Accepted"
                            ? "green"
                            : log.result === "Rejected"
                              ? "red"
                              : log.result.startsWith("Authorized")
                                ? "teal"
                                : "blue"
                        }
                      >
                        {log.result || "-"}
                      </Badge>
                    </Table.Cell>
                    <Table.Cell fontFamily="mono" fontSize="xs">
                      {log.client_id || "-"}
                    </Table.Cell>
                    <Table.Cell>{log.session_time || "-"}</Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </Box>

          <Flex
            justify="space-between"
            align="center"
            mt={4}
            wrap="wrap"
            gap={3}
          >
            <PageSizeSelect
              value={perPage}
              onChange={(n) => {
                setPerPage(n)
                setPage(1)
              }}
              options={[10, 20, 50, 100]}
            />
            <PaginationRoot
              count={filtered.length}
              pageSize={perPage}
              page={page}
              onPageChange={({ page: nextPage }) => setPage(nextPage)}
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

// ─── Tab 2: Authentication Events (DB) ────────────────────────────────────────

function AuthEventsTab() {
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(10)
  const [search, setSearch] = useState("")
  const [resultFilter, setResultFilter] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [month, setMonth] = useState("")
  const [isExporting, setIsExporting] = useState(false)

  // Compute effective start_time & end_time for backend query
  const effectiveStart = dateFrom || (month ? `${month}-01` : "")
  const effectiveEnd = useMemo(() => {
    if (dateTo) return dateTo
    if (month) {
      const [y, m] = month.split("-").map(Number)
      if (y && m) {
        const lastDay = new Date(y, m, 0).getDate()
        return `${month}-${String(lastDay).padStart(2, "0")}`
      }
    }
    return ""
  }, [dateTo, month])

  const query = useQuery({
    queryKey: [
      "radius_auth_events_tab",
      page,
      perPage,
      search,
      resultFilter,
      effectiveStart,
      effectiveEnd,
    ],
    queryFn: () =>
      RadiusEventsApi.readAuthEvents(
        (page - 1) * perPage,
        perPage,
        search.trim(),
        {
          ...(resultFilter ? { result: resultFilter } : {}),
          ...(effectiveStart
            ? { start_time: `${effectiveStart}T00:00:00Z` }
            : {}),
          ...(effectiveEnd ? { end_time: `${effectiveEnd}T23:59:59Z` } : {}),
        },
      ),
    refetchInterval: 10000,
  })

  const events: RadiusAuthEvent[] = query.data?.data ?? []
  const count = query.data?.count ?? 0

  const handleExport = async (format: "csv" | "xlsx") => {
    setIsExporting(true)
    try {
      const batchSize = 500
      let skip = 0
      const all: RadiusAuthEvent[] = []
      while (true) {
        const res = await RadiusEventsApi.readAuthEvents(
          skip,
          batchSize,
          search.trim(),
          {
            ...(resultFilter ? { result: resultFilter } : {}),
            ...(effectiveStart
              ? { start_time: `${effectiveStart}T00:00:00Z` }
              : {}),
            ...(effectiveEnd ? { end_time: `${effectiveEnd}T23:59:59Z` } : {}),
          },
        )
        const batch = res.data ?? []
        all.push(...batch)
        if (
          batch.length < batchSize ||
          all.length >= (res.count ?? all.length)
        ) {
          break
        }
        skip += batch.length
      }

      if (all.length === 0) {
        window.alert("No authentication events match the selected filters.")
        return
      }

      exportRowsToFile(
        all.map((ev) => ({
          Time: formatLogTimestamp(ev.timestamp),
          Username: ev.username,
          "NAS IP": ev.nas_ip,
          "Client IP": ev.client_ip || "",
          Result: ev.result.toUpperCase(),
          "Auth Type": ev.auth_type || "",
          "Reason / Reply": ev.reason || ev.reply_message || "",
        })),
        `radius-auth-events-${month || effectiveStart || "all"}`,
        format,
        "RADIUS Auth Events",
      )
    } finally {
      setIsExporting(false)
    }
  }

  return (
    <Box pt={4}>
      <Flex gap={3} mb={4} wrap="wrap" align="end">
        <Box minW="210px" flex="1">
          <Text fontSize="xs" mb={1} color="fg.muted">
            Search
          </Text>
          <Input
            size="sm"
            placeholder="Search username, NAS IP, reason..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setPage(1)
            }}
          />
        </Box>
        <Box>
          <Text fontSize="xs" mb={1} color="fg.muted">
            From Date
          </Text>
          <Input
            size="sm"
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value)
              setPage(1)
            }}
          />
        </Box>
        <Box>
          <Text fontSize="xs" mb={1} color="fg.muted">
            To Date
          </Text>
          <Input
            size="sm"
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value)
              setPage(1)
            }}
          />
        </Box>
        <Box>
          <Text fontSize="xs" mb={1} color="fg.muted">
            Month
          </Text>
          <Input
            size="sm"
            type="month"
            value={month}
            onChange={(e) => {
              setMonth(e.target.value)
              setPage(1)
            }}
          />
        </Box>
        <Box minW="140px">
          <Text fontSize="xs" mb={1} color="fg.muted">
            Result
          </Text>
          <select
            value={resultFilter}
            onChange={(e) => {
              setResultFilter(e.target.value)
              setPage(1)
            }}
            style={{
              width: "100%",
              padding: "6px 8px",
              borderRadius: "6px",
              border: "1px solid var(--chakra-colors-border-emphasized)",
              background: "transparent",
              fontSize: "14px",
            }}
          >
            <option value="">All Outcomes</option>
            <option value="accept">Accept</option>
            <option value="reject">Reject</option>
          </select>
        </Box>
        <HStack gap={2}>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setSearch("")
              setResultFilter("")
              setDateFrom("")
              setDateTo("")
              setMonth("")
              setPage(1)
            }}
          >
            Clear
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => query.refetch()}
            loading={query.isFetching}
          >
            <FiRefreshCw />
            Refresh
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={isExporting || count === 0}
            onClick={() => handleExport("csv")}
          >
            <FiDownload />
            Export CSV
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={isExporting || count === 0}
            onClick={() => handleExport("xlsx")}
          >
            <FiDownload />
            Export Excel
          </Button>
        </HStack>
      </Flex>

      <Box
        borderWidth="1px"
        borderRadius="xl"
        overflowX="auto"
        bg="bg.panel"
        shadow="sm"
      >
        {query.isPending ? (
          <Flex justify="center" align="center" p={10} gap={3}>
            <Spinner />
            <Text>Loading authentication events...</Text>
          </Flex>
        ) : query.isError ? (
          <Box p={6}>
            <Text color="red.500">
              Unable to load RADIUS authentication events.
            </Text>
          </Box>
        ) : events.length === 0 ? (
          <Box p={8} textAlign="center">
            <Heading size="md" mb={2}>
              No matching authentication events
            </Heading>
            <Text color="fg.muted" fontSize="sm">
              Events will appear when the RADIUS server processes login
              requests.
            </Text>
          </Box>
        ) : (
          <Table.Root size="sm">
            <Table.Header bg="bg.muted">
              <Table.Row>
                <Table.ColumnHeader>Time</Table.ColumnHeader>
                <Table.ColumnHeader>Username</Table.ColumnHeader>
                <Table.ColumnHeader>NAS IP</Table.ColumnHeader>
                <Table.ColumnHeader>Client Address</Table.ColumnHeader>
                <Table.ColumnHeader>Result</Table.ColumnHeader>
                <Table.ColumnHeader>Auth Type</Table.ColumnHeader>
                <Table.ColumnHeader>Reason / Reply</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {events.map((event) => (
                <Table.Row key={event.id}>
                  <Table.Cell whiteSpace="nowrap" fontSize="xs">
                    {formatLogTimestamp(event.timestamp)}
                  </Table.Cell>
                  <Table.Cell fontWeight="medium">{event.username}</Table.Cell>
                  <Table.Cell fontFamily="mono" fontSize="xs">
                    {event.nas_ip}
                  </Table.Cell>
                  <Table.Cell fontFamily="mono" fontSize="xs">
                    {event.client_ip || "—"}
                  </Table.Cell>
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
                  <Table.Cell maxW="260px" whiteSpace="normal" fontSize="xs">
                    {event.reason || event.reply_message || "—"}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
        )}
      </Box>

      <Flex justify="space-between" align="center" mt={4} wrap="wrap" gap={3}>
        <PageSizeSelect
          value={perPage}
          onChange={(n) => {
            setPerPage(n)
            setPage(1)
          }}
          options={[10, 20, 50, 100]}
        />
        <PaginationRoot
          count={count}
          pageSize={perPage}
          page={page}
          onPageChange={({ page: nextPage }) => setPage(nextPage)}
        >
          <Flex>
            <PaginationPrevTrigger />
            <PaginationItems />
            <PaginationNextTrigger />
          </Flex>
        </PaginationRoot>
      </Flex>
    </Box>
  )
}

// ─── Tab 3: Accounting Sessions (DB) ──────────────────────────────────────────

function AccountingSessionsTab() {
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(10)
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [month, setMonth] = useState("")

  const query = useQuery({
    queryKey: ["radius_accounting_tab", search, statusFilter],
    queryFn: () =>
      RadiusEventsApi.readAccounting(0, 500, search.trim(), {
        ...(statusFilter ? { status: statusFilter } : {}),
      }),
    refetchInterval: 10000,
  })

  const rawRecords: RadiusAccountingSession[] = query.data?.data ?? []

  const filtered = useMemo(() => {
    return rawRecords.filter((rec) =>
      matchesDateAndMonth(
        rec.start_time || rec.last_update,
        dateFrom,
        dateTo,
        month,
      ),
    )
  }, [rawRecords, dateFrom, dateTo, month])

  const paged = filtered.slice((page - 1) * perPage, page * perPage)

  const handleExport = (format: "csv" | "xlsx") => {
    if (filtered.length === 0) {
      window.alert("No accounting records match the selected filters.")
      return
    }
    exportRowsToFile(
      filtered.map((rec) => ({
        "Last Update": formatLogTimestamp(rec.last_update),
        Username: rec.username,
        "NAS IP": rec.nas_ip,
        "Client Address": rec.framed_ip || rec.calling_station_id || "",
        "Session ID": rec.session_id,
        Status: rec.status.toUpperCase(),
        Duration: formatDuration(rec.session_time),
        Input: formatBytes(rec.input_octets),
        Output: formatBytes(rec.output_octets),
        "Start Time": formatLogTimestamp(rec.start_time),
        "Stop Time": formatLogTimestamp(rec.stop_time),
      })),
      `radius-accounting-${month || dateFrom || "all"}`,
      format,
      "RADIUS Accounting",
    )
  }

  return (
    <Box pt={4}>
      <Flex gap={3} mb={4} wrap="wrap" align="end">
        <Box minW="210px" flex="1">
          <Text fontSize="xs" mb={1} color="fg.muted">
            Search
          </Text>
          <Input
            size="sm"
            placeholder="Username, NAS IP, session ID..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setPage(1)
            }}
          />
        </Box>
        <Box>
          <Text fontSize="xs" mb={1} color="fg.muted">
            From Date
          </Text>
          <Input
            size="sm"
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value)
              setPage(1)
            }}
          />
        </Box>
        <Box>
          <Text fontSize="xs" mb={1} color="fg.muted">
            To Date
          </Text>
          <Input
            size="sm"
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value)
              setPage(1)
            }}
          />
        </Box>
        <Box>
          <Text fontSize="xs" mb={1} color="fg.muted">
            Month
          </Text>
          <Input
            size="sm"
            type="month"
            value={month}
            onChange={(e) => {
              setMonth(e.target.value)
              setPage(1)
            }}
          />
        </Box>
        <Box minW="140px">
          <Text fontSize="xs" mb={1} color="fg.muted">
            Session Status
          </Text>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value)
              setPage(1)
            }}
            style={{
              width: "100%",
              padding: "6px 8px",
              borderRadius: "6px",
              border: "1px solid var(--chakra-colors-border-emphasized)",
              background: "transparent",
              fontSize: "14px",
            }}
          >
            <option value="">All Statuses</option>
            <option value="start">Start</option>
            <option value="interim">Interim</option>
            <option value="stop">Stop</option>
          </select>
        </Box>
        <HStack gap={2}>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setSearch("")
              setStatusFilter("")
              setDateFrom("")
              setDateTo("")
              setMonth("")
              setPage(1)
            }}
          >
            Clear
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => query.refetch()}
            loading={query.isFetching}
          >
            <FiRefreshCw />
            Refresh
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={filtered.length === 0}
            onClick={() => handleExport("csv")}
          >
            <FiDownload />
            Export CSV
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={filtered.length === 0}
            onClick={() => handleExport("xlsx")}
          >
            <FiDownload />
            Export Excel
          </Button>
        </HStack>
      </Flex>

      <Box
        borderWidth="1px"
        borderRadius="xl"
        overflowX="auto"
        bg="bg.panel"
        shadow="sm"
      >
        {query.isPending ? (
          <Flex justify="center" align="center" p={10} gap={3}>
            <Spinner />
            <Text>Loading accounting sessions...</Text>
          </Flex>
        ) : query.isError ? (
          <Box p={6}>
            <Text color="red.500">Unable to load accounting sessions.</Text>
          </Box>
        ) : filtered.length === 0 ? (
          <Box p={8} textAlign="center">
            <Heading size="md" mb={2}>
              No matching accounting sessions
            </Heading>
            <Text color="fg.muted" fontSize="sm">
              Records appear when NAS devices send RADIUS accounting packets.
            </Text>
          </Box>
        ) : (
          <Table.Root size="sm">
            <Table.Header bg="bg.muted">
              <Table.Row>
                <Table.ColumnHeader>Last Update</Table.ColumnHeader>
                <Table.ColumnHeader>Username</Table.ColumnHeader>
                <Table.ColumnHeader>NAS IP</Table.ColumnHeader>
                <Table.ColumnHeader>Client Address</Table.ColumnHeader>
                <Table.ColumnHeader>Session ID</Table.ColumnHeader>
                <Table.ColumnHeader>Status</Table.ColumnHeader>
                <Table.ColumnHeader>Duration</Table.ColumnHeader>
                <Table.ColumnHeader>Input</Table.ColumnHeader>
                <Table.ColumnHeader>Output</Table.ColumnHeader>
                <Table.ColumnHeader>Start Time</Table.ColumnHeader>
                <Table.ColumnHeader>Stop Time</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {paged.map((rec) => (
                <Table.Row key={rec.id}>
                  <Table.Cell whiteSpace="nowrap" fontSize="xs">
                    {formatLogTimestamp(rec.last_update)}
                  </Table.Cell>
                  <Table.Cell fontWeight="medium">{rec.username}</Table.Cell>
                  <Table.Cell fontFamily="mono" fontSize="xs">
                    {rec.nas_ip}
                  </Table.Cell>
                  <Table.Cell fontFamily="mono" fontSize="xs">
                    {rec.framed_ip || rec.calling_station_id || "—"}
                  </Table.Cell>
                  <Table.Cell
                    maxW="160px"
                    truncate
                    fontFamily="mono"
                    fontSize="xs"
                  >
                    {rec.session_id}
                  </Table.Cell>
                  <Table.Cell>
                    <Badge
                      colorPalette={
                        rec.status === "stop"
                          ? "gray"
                          : rec.status === "interim"
                            ? "blue"
                            : "green"
                      }
                    >
                      {rec.status.toUpperCase()}
                    </Badge>
                  </Table.Cell>
                  <Table.Cell whiteSpace="nowrap">
                    {formatDuration(rec.session_time)}
                  </Table.Cell>
                  <Table.Cell>{formatBytes(rec.input_octets)}</Table.Cell>
                  <Table.Cell>{formatBytes(rec.output_octets)}</Table.Cell>
                  <Table.Cell whiteSpace="nowrap" fontSize="xs">
                    {formatLogTimestamp(rec.start_time)}
                  </Table.Cell>
                  <Table.Cell whiteSpace="nowrap" fontSize="xs">
                    {formatLogTimestamp(rec.stop_time)}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
        )}
      </Box>

      <Flex justify="space-between" align="center" mt={4} wrap="wrap" gap={3}>
        <PageSizeSelect
          value={perPage}
          onChange={(n) => {
            setPerPage(n)
            setPage(1)
          }}
          options={[10, 20, 50, 100]}
        />
        <PaginationRoot
          count={filtered.length}
          pageSize={perPage}
          page={page}
          onPageChange={({ page: nextPage }) => setPage(nextPage)}
        >
          <Flex>
            <PaginationPrevTrigger />
            <PaginationItems />
            <PaginationNextTrigger />
          </Flex>
        </PaginationRoot>
      </Flex>
    </Box>
  )
}

// ─── Main Page ────────────────────────────────────────────────────────────────

function RadiusLogsPage() {
  return (
    <Container maxW="full" pb={8}>
      <PageHeader
        title="RADIUS Logs"
        description="Monitor independent RADIUS device logs, authentication events, and accounting sessions with date, month, search, and export controls."
        icon={FiFileText}
      />

      <Tabs.Root defaultValue="device" mt={6} variant="enclosed">
        <Tabs.List>
          <Tabs.Trigger value="device" gap={2}>
            Device Event Logs
            <Badge size="xs" colorPalette="blue" variant="subtle">
              Auth / Authz / Acct
            </Badge>
          </Tabs.Trigger>
          <Tabs.Trigger value="auth">Authentication Events</Tabs.Trigger>
          <Tabs.Trigger value="accounting">Accounting Sessions</Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="device">
          <DeviceEventsTab />
        </Tabs.Content>
        <Tabs.Content value="auth">
          <AuthEventsTab />
        </Tabs.Content>
        <Tabs.Content value="accounting">
          <AccountingSessionsTab />
        </Tabs.Content>
      </Tabs.Root>
    </Container>
  )
}
