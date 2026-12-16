import { Chart, useChart } from "@chakra-ui/charts"
import {
  Badge,
  Box,
  Button,
  Container,
  Flex,
  Grid,
  GridItem,
  Heading,
  HStack,
  IconButton,
  Input,
  Skeleton,
  Spinner,
  Stat,
  Table,
  Text,
} from "@chakra-ui/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { useMemo, useState } from "react"
import {
  FiActivity,
  FiClock,
  FiCpu,
  FiDownload,
  FiFileText,
  FiFolder,
  FiGlobe,
  FiInbox,
  FiRefreshCw,
  FiServer,
  FiShield,
  FiShieldOff,
  FiSliders,
  FiTrendingUp,
  FiUsers,
} from "react-icons/fi"
import {
  CartesianGrid,
  LabelList,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Sector,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import type { AuditLogPublic, TacacsLogEvent } from "@/client"
import {
  AaaStatisticsService,
  AuditLogsService,
  HostsService,
  ProfilesService,
  RadiusService,
  RadiusUsersGroupsService,
  RulesetsService,
  TacacsGroupsService,
  TacacsLogsService,
  TacacsUsersService,
} from "@/client"
import {
  type RadiusAccountingSession,
  type RadiusAuthEvent,
  RadiusEventsApi,
} from "@/client/radius-events"
import { type RadiusLogLine, RadiusLogsApi } from "@/client/radius-logs"
import { RadiusServiceApi } from "@/client/radius-service"
import { PageHeader } from "@/components/Common/PageHeader"
import { ProtocolSyncBanner } from "@/components/Common/ProtocolSyncBanner"
import useAuth from "@/hooks/useAuth"
import { extractDatePart, parseLogTimestamp } from "@/utils/dateParsing"
import { exportRowsToFile } from "@/utils/exportLogs"

export const Route = createFileRoute("/_layout/")({
  component: Dashboard,
})

// ─── constants ────────────────────────────────────────────────────────────────

type ProtocolFilter = "all" | "tacacs" | "radius"
type FilterMode = "7d" | "30d" | "custom"

const PROTOCOL_LABELS: Record<ProtocolFilter, string> = {
  all: "All Protocols",
  tacacs: "TACACS+",
  radius: "RADIUS",
}

const CHART_COLORS = [
  "blue.500",
  "green.500",
  "pink.500",
  "orange.500",
  "red.500",
]
const FAIL_COLORS = [
  "red.500",
  "orange.500",
  "pink.500",
  "yellow.500",
  "purple.500",
]

const LOG_TYPE_COLOR: Record<string, string> = {
  authentication: "blue",
  authorization: "purple",
  accounting: "teal",
}

const RESULT_COLOR: Record<string, string> = {
  success: "green",
  accept: "green",
  accepted: "green",
  failed: "red",
  reject: "red",
  rejected: "red",
  permit: "teal",
  authorized: "teal",
  deny: "orange",
  start: "blue",
  interim: "cyan",
  stop: "gray",
  recorded: "blue",
  unknown: "gray",
}

const ACTION_COLOR: Record<string, string> = {
  CREATE: "green",
  UPDATE: "blue",
  DELETE: "red",
  LOGIN_SUCCESS: "teal",
  LOGIN_FAILED: "orange",
}

const TACACS_TREND_SERIES = [
  { key: "Auth Success", color: "green" },
  { key: "Auth Fail", color: "red" },
  { key: "Authz Permit", color: "blue" },
  { key: "Authz Deny", color: "orange" },
  { key: "Acct Start", color: "purple" },
  { key: "Acct Stop", color: "gray" },
]

const RADIUS_TREND_SERIES = [
  { key: "RADIUS Accept", color: "teal" },
  { key: "RADIUS Reject", color: "pink" },
  { key: "RADIUS Acct Start", color: "cyan" },
  { key: "RADIUS Acct Stop", color: "yellow" },
]

const FILTER_LABELS: Record<FilterMode, string> = {
  "7d": "Last 7 Days",
  "30d": "Last 30 Days",
  custom: "Date Range",
}

const TREND_LABEL: Record<FilterMode, string> = {
  "7d": "Last 7 Days AAA Trend",
  "30d": "Last 30 Days AAA Trend",
  custom: "AAA Trend — Custom Range",
}

// ─── date & aggregation helpers ───────────────────────────────────────────────

function toIsoDate(d: Date): string {
  return d.toISOString().split("T")[0]
}

function getRangeBounds(
  mode: FilterMode,
  customStart: string,
  customEnd: string,
): { start?: string; end?: string; rangeDate?: string } {
  const today = new Date()
  const end = toIsoDate(today)
  if (mode === "7d") {
    const s = new Date(today)
    s.setDate(today.getDate() - 6)
    const start = toIsoDate(s)
    return { start, end, rangeDate: `${start},${end}` }
  }
  if (mode === "30d") {
    const s = new Date(today)
    s.setDate(today.getDate() - 29)
    const start = toIsoDate(s)
    return { start, end, rangeDate: `${start},${end}` }
  }
  if (customStart && customEnd) {
    return {
      start: customStart,
      end: customEnd,
      rangeDate: `${customStart},${customEnd}`,
    }
  }
  return {}
}

function enumerateDates(start?: string, end?: string): string[] {
  if (!start || !end) return []
  const dates: string[] = []
  const cursor = new Date(`${start}T12:00:00`)
  const last = new Date(`${end}T12:00:00`)
  if (Number.isNaN(cursor.getTime()) || Number.isNaN(last.getTime())) return []
  let guard = 0
  while (cursor <= last && guard < 366) {
    dates.push(toIsoDate(cursor))
    cursor.setDate(cursor.getDate() + 1)
    guard += 1
  }
  return dates
}

interface PieData {
  name: string
  value: number
  color: string
}

function topNMap(
  counts: Map<string, number>,
  colors: string[],
  n = 5,
): PieData[] {
  return Array.from(counts.entries())
    .filter(([name, value]) => Boolean(name) && value > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([name, value], i) => ({
      name,
      value,
      color: colors[i % colors.length],
    }))
}

function buildCombinedTrendData(
  stats: any,
  radiusAuthEvents: RadiusAuthEvent[],
  radiusAccounting: RadiusAccountingSession[],
  protocol: ProtocolFilter,
  start?: string,
  end?: string,
) {
  const toMap = (arr: any[] | undefined) =>
    Object.fromEntries((arr ?? []).map((d: any) => [d.date, d.count]))

  const authSuccess = toMap(stats?.last_range_days_authentication_success)
  const authFail = toMap(stats?.last_range_days_authentication_fail)
  const authzPermit = toMap(stats?.last_range_days_authorization_permit)
  const authzDeny = toMap(stats?.last_range_days_authorization_deny)
  const acctStart = toMap(stats?.last_range_days_accounting_start)
  const acctStop = toMap(stats?.last_range_days_accounting_stop)

  const radiusAcceptByDate = new Map<string, number>()
  const radiusRejectByDate = new Map<string, number>()
  const radiusAcctStartByDate = new Map<string, number>()
  const radiusAcctStopByDate = new Map<string, number>()

  for (const ev of radiusAuthEvents) {
    const day = extractDatePart(ev.timestamp)
    if (!day) continue
    if (ev.result.toLowerCase() === "accept") {
      radiusAcceptByDate.set(day, (radiusAcceptByDate.get(day) ?? 0) + 1)
    } else {
      radiusRejectByDate.set(day, (radiusRejectByDate.get(day) ?? 0) + 1)
    }
  }

  for (const acct of radiusAccounting) {
    const startDay = extractDatePart(acct.start_time || acct.last_update)
    if (startDay) {
      radiusAcctStartByDate.set(
        startDay,
        (radiusAcctStartByDate.get(startDay) ?? 0) + 1,
      )
    }
    if (acct.status === "stop") {
      const stopDay = extractDatePart(acct.stop_time || acct.last_update)
      if (stopDay) {
        radiusAcctStopByDate.set(
          stopDay,
          (radiusAcctStopByDate.get(stopDay) ?? 0) + 1,
        )
      }
    }
  }

  const tacacsDates = (stats?.last_range_days_authentication_success ?? []).map(
    (d: any) => String(d.date),
  )
  const dates =
    tacacsDates.length > 0 ? tacacsDates : enumerateDates(start, end)

  if (dates.length === 0) return []

  const hasTacacsData = tacacsDates.length > 0
  const hasRadiusData =
    radiusAuthEvents.length > 0 || radiusAccounting.length > 0

  if (protocol === "tacacs" && !hasTacacsData) return []
  if (protocol === "radius" && !hasRadiusData) return []
  if (protocol === "all" && !hasTacacsData && !hasRadiusData) return []

  return dates.map((isoDate: string) => ({
    date: new Date(`${isoDate}T12:00:00`).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    }),
    "Auth Success": authSuccess[isoDate] ?? 0,
    "Auth Fail": authFail[isoDate] ?? 0,
    "Authz Permit": authzPermit[isoDate] ?? 0,
    "Authz Deny": authzDeny[isoDate] ?? 0,
    "Acct Start": acctStart[isoDate] ?? 0,
    "Acct Stop": acctStop[isoDate] ?? 0,
    "RADIUS Accept": radiusAcceptByDate.get(isoDate) ?? 0,
    "RADIUS Reject": radiusRejectByDate.get(isoDate) ?? 0,
    "RADIUS Acct Start": radiusAcctStartByDate.get(isoDate) ?? 0,
    "RADIUS Acct Stop": radiusAcctStopByDate.get(isoDate) ?? 0,
  }))
}

// ─── sub-components ───────────────────────────────────────────────────────────

interface StatCardProps {
  label: string
  value: number | undefined
  tacacsValue?: number
  radiusValue?: number
  protocolFilter: ProtocolFilter
  highlight?: "danger" | "success" | "none"
}

function StatCard({
  label,
  value,
  tacacsValue,
  radiusValue,
  protocolFilter,
  highlight = "none",
}: StatCardProps) {
  let Icon = FiActivity
  let colorPalette = "teal"
  let borderLeftColor = "teal.500"

  if (highlight === "success") {
    Icon = FiShield
    colorPalette = "green"
    borderLeftColor = "green.500"
  } else if (highlight === "danger") {
    Icon = FiShieldOff
    colorPalette = "red"
    borderLeftColor = "red.500"
  } else if (label.toLowerCase().includes("source")) {
    Icon = FiGlobe
    colorPalette = "purple"
    borderLeftColor = "purple.500"
  } else if (label.toLowerCase().includes("nas")) {
    Icon = FiServer
    colorPalette = "blue"
    borderLeftColor = "blue.500"
  }

  return (
    <Box
      p={5}
      bg="bg.panel"
      borderWidth="1px"
      borderLeftWidth="4px"
      borderLeftColor={borderLeftColor}
      borderRadius="xl"
      shadow="sm"
      transition="all 0.2s"
      _hover={{ shadow: "md", borderColor: borderLeftColor }}
      h="100%"
    >
      <Flex align="flex-start" justify="space-between" gap={3}>
        <Stat.Root>
          <Stat.Label
            fontSize="xs"
            fontWeight="semibold"
            textTransform="uppercase"
            letterSpacing="wider"
            color="fg.muted"
          >
            {label}
          </Stat.Label>
          <Stat.ValueText
            fontSize="4xl"
            fontWeight="extrabold"
            mt={2}
            fontFamily="mono"
          >
            {value ?? 0}
          </Stat.ValueText>
          {protocolFilter === "all" && (
            <HStack gap={1.5} mt={2} wrap="wrap">
              <Badge size="xs" colorPalette="teal" variant="subtle">
                TACACS: {tacacsValue ?? 0}
              </Badge>
              <Badge size="xs" colorPalette="blue" variant="subtle">
                RADIUS: {radiusValue ?? 0}
              </Badge>
            </HStack>
          )}
        </Stat.Root>
        <Box
          p={3}
          bg={`${colorPalette}.muted`}
          color={`${colorPalette}.fg`}
          borderRadius="lg"
          shadow="xs"
        >
          <Icon fontSize="22px" />
        </Box>
      </Flex>
    </Box>
  )
}

function StatPie({ title, data }: { title: string; data: PieData[] }) {
  const chart = useChart({ data })

  return (
    <Box
      p={5}
      bg="bg.panel"
      borderWidth="1px"
      borderRadius="xl"
      shadow="sm"
      h="100%"
    >
      <Heading size="sm" mb={4} fontWeight="bold">
        {title}
      </Heading>
      {data.length === 0 ? (
        <Flex
          direction="column"
          align="center"
          justify="center"
          h="180px"
          gap={2}
        >
          <Box p={3} bg="bg.muted" borderRadius="full" color="fg.subtle">
            <FiInbox fontSize="20px" />
          </Box>
          <Text color="fg.muted" fontSize="sm" fontWeight="semibold">
            No activity
          </Text>
          <Text color="fg.subtle" fontSize="xs" textAlign="center">
            No records for selected period
          </Text>
        </Flex>
      ) : (
        <Chart.Root boxSize="200px" mx="auto" chart={chart}>
          <PieChart responsive>
            <Tooltip
              cursor={false}
              animationDuration={100}
              content={<Chart.Tooltip hideLabel />}
            />
            <Legend content={<Chart.Legend />} />
            <Pie
              isAnimationActive={false}
              data={chart.data}
              dataKey={chart.key("value")}
              shape={(props) => (
                <Sector {...props} fill={chart.color(props.payload!.color)} />
              )}
            >
              <LabelList position="inside" fill="white" stroke="none" />
            </Pie>
          </PieChart>
        </Chart.Root>
      )}
    </Box>
  )
}

function SectionHeading({
  children,
  action,
}: {
  children: React.ReactNode
  action?: React.ReactNode
}) {
  return (
    <Flex align="center" justify="space-between" mb={3} wrap="wrap" gap={2}>
      <Heading size="md">{children}</Heading>
      {action}
    </Flex>
  )
}

function FilterBar({
  mode,
  onMode,
  customStart,
  customEnd,
  onCustomStart,
  onCustomEnd,
}: {
  mode: FilterMode
  onMode: (m: FilterMode) => void
  customStart: string
  customEnd: string
  onCustomStart: (s: string) => void
  onCustomEnd: (s: string) => void
}) {
  return (
    <Flex gap={3} flexWrap="wrap" align="center">
      <Flex gap={2} align="center" flexShrink={0}>
        {(["7d", "30d", "custom"] as FilterMode[]).map((m) => (
          <Button
            key={m}
            size="sm"
            variant={mode === m ? "solid" : "outline"}
            colorPalette={mode === m ? "blue" : "gray"}
            onClick={() => onMode(m)}
          >
            {FILTER_LABELS[m]}
          </Button>
        ))}
      </Flex>

      {mode === "custom" && (
        <Flex gap={2} align="center" flexShrink={0}>
          <Input
            size="sm"
            type="date"
            value={customStart}
            onChange={(e) => onCustomStart(e.target.value)}
            maxW="160px"
            minW="130px"
          />
          <Text fontSize="sm" color="fg.muted" whiteSpace="nowrap">
            to
          </Text>
          <Input
            size="sm"
            type="date"
            value={customEnd}
            onChange={(e) => onCustomEnd(e.target.value)}
            maxW="160px"
            minW="130px"
          />
        </Flex>
      )}
    </Flex>
  )
}

// ─── Today's AAA Log Summary (TACACS + RADIUS) ───────────────────────────────

function TodayLogSummary({
  protocol,
  radiusAuthToday,
  radiusLogsToday,
  radiusAcctSessions,
  isSuperuser,
}: {
  protocol: ProtocolFilter
  radiusAuthToday: RadiusAuthEvent[]
  radiusLogsToday: RadiusLogLine[]
  radiusAcctSessions: RadiusAccountingSession[]
  isSuperuser: boolean
}) {
  const { data: tacacsSummary, isLoading } = useQuery({
    queryKey: ["tacacs_log_summary_today"],
    queryFn: () => TacacsLogsService.getLogEventsSummary(),
    refetchInterval: 60_000,
    enabled: protocol !== "radius",
  })

  const todayStr = toIsoDate(new Date())

  const radiusAuthAccept = radiusAuthToday.filter(
    (e) => e.result.toLowerCase() === "accept",
  ).length
  const radiusAuthReject = radiusAuthToday.filter(
    (e) => e.result.toLowerCase() !== "accept",
  ).length
  const radiusAuthzCount = radiusLogsToday.filter(
    (l) => l.activity.toLowerCase() === "authorization",
  ).length
  const radiusAcctStart = radiusAcctSessions.filter(
    (s) =>
      s.status !== "stop" &&
      extractDatePart(s.start_time || s.last_update) === todayStr,
  ).length
  const radiusAcctStop = radiusAcctSessions.filter(
    (s) =>
      s.status === "stop" &&
      extractDatePart(s.stop_time || s.last_update) === todayStr,
  ).length

  const tAuthSuccess =
    protocol === "radius" ? 0 : (tacacsSummary?.authentication?.success ?? 0)
  const tAuthFail =
    protocol === "radius" ? 0 : (tacacsSummary?.authentication?.failed ?? 0)
  const tAuthzPermit =
    protocol === "radius" ? 0 : (tacacsSummary?.authorization?.permit ?? 0)
  const tAuthzDeny =
    protocol === "radius" ? 0 : (tacacsSummary?.authorization?.deny ?? 0)
  const tAcctStart =
    protocol === "radius" ? 0 : (tacacsSummary?.accounting?.start ?? 0)
  const tAcctStop =
    protocol === "radius" ? 0 : (tacacsSummary?.accounting?.stop ?? 0)

  const rAuthAccept = protocol === "tacacs" ? 0 : radiusAuthAccept
  const rAuthReject = protocol === "tacacs" ? 0 : radiusAuthReject
  const rAuthz = protocol === "tacacs" ? 0 : radiusAuthzCount
  const rAcctStart = protocol === "tacacs" ? 0 : radiusAcctStart
  const rAcctStop = protocol === "tacacs" ? 0 : radiusAcctStop

  const cards = [
    {
      label: "Authentication",
      badges: [
        {
          label: `✓ ${tAuthSuccess + rAuthAccept} success`,
          color: "green",
        },
        {
          label: `✗ ${tAuthFail + rAuthReject} failed`,
          color: "red",
        },
      ],
      breakdown:
        protocol === "all" && isSuperuser
          ? `TACACS: ${tAuthSuccess}/${tAuthFail} · RADIUS: ${rAuthAccept}/${rAuthReject}`
          : null,
    },
    {
      label: "Authorization",
      badges: [
        {
          label: `✓ ${tAuthzPermit + rAuthz} permit / authorized`,
          color: "teal",
        },
        { label: `✗ ${tAuthzDeny} deny`, color: "orange" },
      ],
      breakdown:
        protocol === "all" && isSuperuser
          ? `TACACS: ${tAuthzPermit}/${tAuthzDeny} · RADIUS authz: ${rAuthz}`
          : null,
    },
    {
      label: "Accounting",
      badges: [
        { label: `▶ ${tAcctStart + rAcctStart} start`, color: "blue" },
        { label: `■ ${tAcctStop + rAcctStop} stop`, color: "gray" },
      ],
      breakdown:
        protocol === "all" && isSuperuser
          ? `TACACS: ${tAcctStart}/${tAcctStop} · RADIUS: ${rAcctStart}/${rAcctStop}`
          : null,
    },
  ]

  return (
    <GridItem colSpan={{ base: 1, sm: 2, md: 4 }}>
      <SectionHeading
        action={
          <HStack gap={4}>
            {protocol !== "radius" && (
              <Link to={"/tacacs_logs" as any}>
                <Text
                  fontSize="sm"
                  color="teal.500"
                  fontWeight="semibold"
                  _hover={{ color: "teal.600", textDecoration: "underline" }}
                >
                  TACACS Logs →
                </Text>
              </Link>
            )}
            {protocol !== "tacacs" && isSuperuser && (
              <Link to={"/radius/logs" as any}>
                <Text
                  fontSize="sm"
                  color="blue.500"
                  fontWeight="semibold"
                  _hover={{ color: "blue.600", textDecoration: "underline" }}
                >
                  RADIUS Logs →
                </Text>
              </Link>
            )}
          </HStack>
        }
      >
        Today's AAA Log Summary
      </SectionHeading>
      <Grid templateColumns={{ base: "1fr", sm: "repeat(3, 1fr)" }} gap={4}>
        {cards.map(({ label, badges, breakdown }) => (
          <Box
            key={label}
            p={5}
            bg="bg.panel"
            borderWidth="1px"
            borderRadius="xl"
            shadow="sm"
          >
            <Text
              fontWeight="bold"
              mb={3}
              fontSize="xs"
              textTransform="uppercase"
              letterSpacing="wider"
              color="fg.muted"
            >
              {label}
            </Text>
            {isLoading && protocol !== "radius" ? (
              <Skeleton height="32px" />
            ) : (
              <>
                <Flex gap={2.5} flexWrap="wrap">
                  {badges.map((b) => (
                    <Badge
                      key={b.label}
                      colorPalette={b.color}
                      size="md"
                      variant="subtle"
                      fontWeight="bold"
                    >
                      {b.label}
                    </Badge>
                  ))}
                </Flex>
                {breakdown && (
                  <Text fontSize="xs" color="fg.subtle" mt={2.5}>
                    {breakdown}
                  </Text>
                )}
              </>
            )}
          </Box>
        ))}
      </Grid>
    </GridItem>
  )
}

// ─── Config Overview (TACACS + RADIUS) ────────────────────────────────────────

interface ConfigItem {
  label: string
  protocol: "TACACS" | "RADIUS"
  to: string
  queryKey: string
  icon: any
  superuserOnly?: boolean
  fn: () => Promise<any>
}

const CONFIG_ITEMS: ConfigItem[] = [
  {
    label: "Hosts",
    protocol: "TACACS",
    to: "/hosts",
    queryKey: "config_count_hosts",
    icon: FiServer,
    fn: () => HostsService.readHosts({ limit: 1 }),
  },
  {
    label: "NAS Clients",
    protocol: "RADIUS",
    to: "/radius/nas_clients",
    queryKey: "config_count_radius_nas_clients",
    icon: FiCpu,
    superuserOnly: true,
    fn: () => RadiusService.readNasClients({ limit: 1 }),
  },
  {
    label: "TACACS Users",
    protocol: "TACACS",
    to: "/tacacs_users",
    queryKey: "config_count_users",
    icon: FiUsers,
    fn: () => TacacsUsersService.readTacacsUsers({ limit: 1 }),
  },
  {
    label: "RADIUS Users",
    protocol: "RADIUS",
    to: "/radius/users_groups",
    queryKey: "config_count_radius_users",
    icon: FiUsers,
    superuserOnly: true,
    fn: () => RadiusUsersGroupsService.readRadiusUsers({ limit: 1 }),
  },
  {
    label: "TACACS Groups",
    protocol: "TACACS",
    to: "/groups",
    queryKey: "config_count_groups",
    icon: FiFolder,
    fn: () => TacacsGroupsService.readTacacsGroups({ limit: 1 }),
  },
  {
    label: "RADIUS Groups",
    protocol: "RADIUS",
    to: "/groups",
    queryKey: "config_count_radius_groups",
    icon: FiFolder,
    superuserOnly: true,
    fn: () => RadiusUsersGroupsService.readRadiusGroups({ limit: 1 }),
  },
  {
    label: "Profiles",
    protocol: "TACACS",
    to: "/profiles",
    queryKey: "config_count_profiles",
    icon: FiFileText,
    fn: () => ProfilesService.readProfiles({ limit: 1 }),
  },
  {
    label: "Rulesets",
    protocol: "TACACS",
    to: "/rulesets",
    queryKey: "config_count_rulesets",
    icon: FiSliders,
    fn: () => RulesetsService.readRulesets({ limit: 1 }),
  },
]

function ConfigCountCard({
  label,
  protocol,
  to,
  queryKey,
  fn,
  icon: Icon,
}: ConfigItem) {
  const { data, isLoading } = useQuery({ queryKey: [queryKey], queryFn: fn })
  return (
    <Link to={to as any} style={{ display: "block", height: "100%" }}>
      <Box
        p={4}
        bg="bg.panel"
        borderWidth="1px"
        borderRadius="xl"
        h="100%"
        cursor="pointer"
        transition="all 0.2s cubic-bezier(0.4, 0, 0.2, 1)"
        _hover={{
          borderColor: protocol === "RADIUS" ? "blue.500" : "teal.500",
          shadow: "md",
          transform: "translateY(-3px)",
        }}
      >
        <Flex justify="space-between" align="flex-start" gap={2}>
          <Stat.Root>
            <HStack gap={1.5} mb={1}>
              <Badge
                size="xs"
                colorPalette={protocol === "RADIUS" ? "blue" : "teal"}
                variant="subtle"
              >
                {protocol}
              </Badge>
            </HStack>
            <Stat.Label fontSize="sm" color="fg.muted" fontWeight="medium">
              {label}
            </Stat.Label>
            {isLoading ? (
              <Skeleton height="32px" mt={2} />
            ) : (
              <Stat.ValueText
                fontSize="3xl"
                fontWeight="extrabold"
                mt={1}
                fontFamily="mono"
              >
                {data?.count ?? 0}
              </Stat.ValueText>
            )}
          </Stat.Root>
          <Box
            p={2.5}
            bg="bg.muted"
            color="fg.muted"
            borderRadius="lg"
            transition="all 0.2s"
          >
            <Icon fontSize="18px" />
          </Box>
        </Flex>
      </Box>
    </Link>
  )
}

function ConfigOverview({
  protocol,
  isSuperuser,
}: {
  protocol: ProtocolFilter
  isSuperuser: boolean
}) {
  const radiusStatusQuery = useQuery({
    queryKey: ["radius_service_status"],
    queryFn: () => RadiusServiceApi.readStatus(),
    enabled: isSuperuser && protocol !== "tacacs",
    retry: false,
    refetchInterval: 30_000,
  })

  const visibleItems = CONFIG_ITEMS.filter((item) => {
    if (item.superuserOnly && !isSuperuser) return false
    if (protocol === "tacacs") return item.protocol === "TACACS"
    if (protocol === "radius") return item.protocol === "RADIUS"
    return true
  })

  const radiusStatus = radiusStatusQuery.data

  return (
    <GridItem colSpan={{ base: 1, sm: 2, md: 4 }}>
      <SectionHeading
        action={
          isSuperuser &&
          protocol !== "tacacs" &&
          radiusStatus && (
            <Link to={"/radius/server_config" as any}>
              <HStack gap={2}>
                <Badge
                  colorPalette={radiusStatus.running ? "green" : "red"}
                  variant="subtle"
                  size="sm"
                >
                  RADIUS Engine: {radiusStatus.running ? "Running" : "Stopped"}
                </Badge>
                <Badge colorPalette="blue" variant="outline" size="sm">
                  {radiusStatus.active_sessions} Active Sessions
                </Badge>
              </HStack>
            </Link>
          )
        }
      >
        Configuration Overview
      </SectionHeading>
      <Grid
        templateColumns={{
          base: "repeat(2, 1fr)",
          sm: "repeat(3, 1fr)",
          lg: "repeat(4, 1fr)",
        }}
        gap={4}
      >
        {visibleItems.map((item) => (
          <ConfigCountCard key={item.label} {...item} />
        ))}
      </Grid>
    </GridItem>
  )
}

// ─── Recent Activity ──────────────────────────────────────────────────────────

function RecentActivity() {
  const { data, isLoading } = useQuery({
    queryKey: ["recent_audit_logs"],
    queryFn: () => AuditLogsService.readAuditLogs({ limit: 10 }),
  })

  const logs = data?.data ?? []

  return (
    <GridItem colSpan={{ base: 1, sm: 2, md: 4 }}>
      <SectionHeading
        action={
          <Link to={"/audit_logs" as any}>
            <Text
              fontSize="sm"
              color="teal.500"
              fontWeight="semibold"
              _hover={{ color: "teal.600", textDecoration: "underline" }}
            >
              View all →
            </Text>
          </Link>
        }
      >
        Recent User Activity
      </SectionHeading>
      {isLoading ? (
        <Flex justify="center" py={4}>
          <Spinner size="sm" />
        </Flex>
      ) : logs.length === 0 ? (
        <Text color="fg.muted" fontSize="sm">
          No recent activity.
        </Text>
      ) : (
        <Box
          borderWidth="1px"
          borderRadius="xl"
          overflowX="auto"
          bg="bg.panel"
          shadow="sm"
        >
          <Table.Root size="sm" variant="line">
            <Table.Header bg="bg.muted">
              <Table.Row>
                <Table.ColumnHeader>Time</Table.ColumnHeader>
                <Table.ColumnHeader>User</Table.ColumnHeader>
                <Table.ColumnHeader>Action</Table.ColumnHeader>
                <Table.ColumnHeader>Entity</Table.ColumnHeader>
                <Table.ColumnHeader>Description</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {logs.map((log: AuditLogPublic) => (
                <Table.Row key={log.id} _hover={{ bg: "bg.muted/50" }}>
                  <Table.Cell
                    whiteSpace="nowrap"
                    fontSize="xs"
                    color="fg.muted"
                  >
                    {new Date(log.created_at).toLocaleString("en-US", {
                      hour12: false,
                    })}
                  </Table.Cell>
                  <Table.Cell
                    fontSize="xs"
                    maxW="32"
                    truncate
                    fontWeight="medium"
                  >
                    {log.user_email}
                  </Table.Cell>
                  <Table.Cell>
                    <Badge
                      colorPalette={ACTION_COLOR[log.action] ?? "gray"}
                      size="sm"
                      variant="subtle"
                    >
                      {log.action}
                    </Badge>
                  </Table.Cell>
                  <Table.Cell fontSize="xs" fontFamily="mono">
                    {log.entity_type}
                    {log.entity_id ? ` #${log.entity_id.slice(0, 8)}` : ""}
                  </Table.Cell>
                  <Table.Cell fontSize="xs" maxW="48" truncate color="fg.muted">
                    {log.description ?? "—"}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
        </Box>
      )}
    </GridItem>
  )
}

// ─── Latest TACACS & RADIUS Logs ──────────────────────────────────────────────

interface UnifiedLogRow {
  id: string
  protocol: "TACACS+" | "RADIUS"
  timestampMs: number
  timestampLabel: string
  type: string
  username: string
  nasIp: string
  clientIp: string
  result: string
  details: string
}

function LatestUnifiedLogs({
  protocol,
  isSuperuser,
}: {
  protocol: ProtocolFilter
  isSuperuser: boolean
}) {
  const today = toIsoDate(new Date())
  const sevenDaysAgo = toIsoDate(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000))

  const tacacsQuery = useQuery({
    queryKey: ["dashboard_last_tacacs_logs"],
    queryFn: () =>
      TacacsLogsService.listLogEvents({
        date_from: sevenDaysAgo,
        date_to: today,
        limit: 20,
      }),
    enabled: protocol !== "radius",
  })

  const radiusAuthQuery = useQuery({
    queryKey: ["dashboard_last_radius_auth"],
    queryFn: () => RadiusEventsApi.readAuthEvents(0, 20),
    enabled: isSuperuser && protocol !== "tacacs",
    retry: false,
  })

  const radiusLogsQuery = useQuery({
    queryKey: ["dashboard_last_radius_device_logs"],
    queryFn: () => RadiusLogsApi.readLogs(0, 20),
    enabled: isSuperuser && protocol !== "tacacs",
    retry: false,
  })

  const rows: UnifiedLogRow[] = useMemo(() => {
    const combined: UnifiedLogRow[] = []

    if (protocol !== "radius") {
      const tacacsEvents: TacacsLogEvent[] = tacacsQuery.data?.data ?? []
      tacacsEvents.forEach((ev, idx) => {
        const dt = parseLogTimestamp(ev.timestamp)
        combined.push({
          id: `tacacs-${idx}-${ev.timestamp}`,
          protocol: "TACACS+",
          timestampMs: dt ? dt.getTime() : 0,
          timestampLabel: dt
            ? dt.toLocaleString("en-US", { hour12: false })
            : ev.timestamp,
          type: ev.log_type,
          username: ev.username,
          nasIp: ev.nas_ip,
          clientIp: ev.client_ip,
          result: ev.result?.toUpperCase() ?? "UNKNOWN",
          details: ev.command ?? ev.message ?? "—",
        })
      })
    }

    if (protocol !== "tacacs" && isSuperuser) {
      const rLogs: RadiusLogLine[] = radiusLogsQuery.data?.data ?? []
      if (rLogs.length > 0) {
        rLogs.forEach((ev) => {
          const dt = parseLogTimestamp(ev.timestamp)
          combined.push({
            id: `radius-log-${ev.line_number}-${ev.timestamp}`,
            protocol: "RADIUS",
            timestampMs: dt ? dt.getTime() : 0,
            timestampLabel: dt
              ? dt.toLocaleString("en-US", { hour12: false })
              : ev.timestamp,
            type: ev.activity.toLowerCase(),
            username: ev.username || "—",
            nasIp: ev.nas_ip || "—",
            clientIp: ev.client_id || "—",
            result: ev.result?.toUpperCase() || "RECORDED",
            details: ev.device_name
              ? `${ev.device_name}${ev.session_time ? ` (${ev.session_time}s)` : ""}`
              : ev.session_id || "—",
          })
        })
      } else {
        const rEvents: RadiusAuthEvent[] = radiusAuthQuery.data?.data ?? []
        rEvents.forEach((ev) => {
          const dt = parseLogTimestamp(ev.timestamp)
          combined.push({
            id: `radius-auth-${ev.id}`,
            protocol: "RADIUS",
            timestampMs: dt ? dt.getTime() : 0,
            timestampLabel: dt
              ? dt.toLocaleString("en-US", { hour12: false })
              : ev.timestamp,
            type: "authentication",
            username: ev.username,
            nasIp: ev.nas_ip,
            clientIp: ev.client_ip ?? "—",
            result: ev.result.toUpperCase(),
            details: ev.reason || ev.reply_message || ev.auth_type || "—",
          })
        })
      }
    }

    return combined.sort((a, b) => b.timestampMs - a.timestampMs).slice(0, 25)
  }, [
    protocol,
    isSuperuser,
    tacacsQuery.data,
    radiusAuthQuery.data,
    radiusLogsQuery.data,
  ])

  const handleExport = (format: "csv" | "xlsx") => {
    if (rows.length === 0) return
    exportRowsToFile(
      rows.map((r) => ({
        Time: r.timestampLabel,
        Protocol: r.protocol,
        Type: r.type,
        User: r.username,
        "NAS IP": r.nasIp,
        "Client IP": r.clientIp,
        Result: r.result,
        Details: r.details,
      })),
      `aaa-latest-logs-${today}`,
      format,
      "AAA Logs",
    )
  }

  const isLoading =
    (protocol !== "radius" && tacacsQuery.isLoading) ||
    (protocol !== "tacacs" &&
      isSuperuser &&
      radiusLogsQuery.isLoading &&
      radiusAuthQuery.isLoading)

  return (
    <GridItem colSpan={{ base: 1, sm: 2, md: 4 }}>
      <SectionHeading
        action={
          <HStack gap={2} wrap="wrap">
            <Button
              size="xs"
              variant="outline"
              disabled={rows.length === 0}
              onClick={() => handleExport("csv")}
            >
              <FiDownload />
              Export CSV
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={rows.length === 0}
              onClick={() => handleExport("xlsx")}
            >
              <FiDownload />
              Export Excel
            </Button>
            {protocol !== "radius" && (
              <Link to={"/tacacs_logs" as any}>
                <Text
                  fontSize="sm"
                  color="teal.500"
                  fontWeight="semibold"
                  _hover={{ color: "teal.600", textDecoration: "underline" }}
                >
                  TACACS Logs →
                </Text>
              </Link>
            )}
            {protocol !== "tacacs" && isSuperuser && (
              <Link to={"/radius/logs" as any}>
                <Text
                  fontSize="sm"
                  color="blue.500"
                  fontWeight="semibold"
                  _hover={{ color: "blue.600", textDecoration: "underline" }}
                >
                  RADIUS Logs →
                </Text>
              </Link>
            )}
          </HStack>
        }
      >
        Latest TACACS & RADIUS Logs
      </SectionHeading>
      {isLoading ? (
        <Flex justify="center" py={4}>
          <Spinner size="sm" />
        </Flex>
      ) : rows.length === 0 ? (
        <Text color="fg.muted" fontSize="sm">
          No logs recorded in the last 7 days for the selected filter.
        </Text>
      ) : (
        <Box
          borderWidth="1px"
          borderRadius="xl"
          overflowX="auto"
          bg="bg.panel"
          shadow="sm"
        >
          <Table.Root size="sm" variant="line">
            <Table.Header bg="bg.muted">
              <Table.Row>
                <Table.ColumnHeader>Time</Table.ColumnHeader>
                <Table.ColumnHeader>Protocol</Table.ColumnHeader>
                <Table.ColumnHeader>Type</Table.ColumnHeader>
                <Table.ColumnHeader>User</Table.ColumnHeader>
                <Table.ColumnHeader>NAS IP</Table.ColumnHeader>
                <Table.ColumnHeader>Client IP</Table.ColumnHeader>
                <Table.ColumnHeader>Result</Table.ColumnHeader>
                <Table.ColumnHeader>Command / Details</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {rows.map((log) => (
                <Table.Row key={log.id} _hover={{ bg: "bg.muted/50" }}>
                  <Table.Cell
                    whiteSpace="nowrap"
                    fontSize="xs"
                    color="fg.muted"
                  >
                    {log.timestampLabel}
                  </Table.Cell>
                  <Table.Cell>
                    <Badge
                      colorPalette={log.protocol === "RADIUS" ? "blue" : "teal"}
                      size="sm"
                      variant="solid"
                    >
                      {log.protocol}
                    </Badge>
                  </Table.Cell>
                  <Table.Cell>
                    <Badge
                      colorPalette={LOG_TYPE_COLOR[log.type] ?? "gray"}
                      size="sm"
                      variant="subtle"
                    >
                      {log.type}
                    </Badge>
                  </Table.Cell>
                  <Table.Cell
                    fontSize="xs"
                    maxW="28"
                    truncate
                    fontWeight="medium"
                  >
                    {log.username}
                  </Table.Cell>
                  <Table.Cell fontSize="xs" color="fg.muted" fontFamily="mono">
                    {log.nasIp}
                  </Table.Cell>
                  <Table.Cell fontSize="xs" color="fg.muted" fontFamily="mono">
                    {log.clientIp}
                  </Table.Cell>
                  <Table.Cell>
                    <Badge
                      colorPalette={
                        RESULT_COLOR[log.result.toLowerCase()] ?? "gray"
                      }
                      size="sm"
                      variant="subtle"
                    >
                      {log.result}
                    </Badge>
                  </Table.Cell>
                  <Table.Cell
                    fontSize="xs"
                    maxW="48"
                    truncate
                    color="fg.muted"
                    title={log.details}
                    fontFamily="mono"
                  >
                    {log.details}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
        </Box>
      )}
    </GridItem>
  )
}

// ─── Dashboard ────────────────────────────────────────────────────────────────

function Dashboard() {
  const { user: currentUser } = useAuth()
  const isSuperuser = Boolean(currentUser?.is_superuser)

  const [protocol, setProtocol] = useState<ProtocolFilter>("all")
  const [filterMode, setFilterMode] = useState<FilterMode>("7d")
  const [customStart, setCustomStart] = useState("")
  const [customEnd, setCustomEnd] = useState("")
  const queryClient = useQueryClient()

  const { start, end, rangeDate } = getRangeBounds(
    filterMode,
    customStart,
    customEnd,
  )

  const todayStr = toIsoDate(new Date())

  const {
    data: stats,
    isLoading,
    error,
    isFetching,
    dataUpdatedAt,
  } = useQuery({
    queryKey: ["aaa_statistics"],
    queryFn: () => AaaStatisticsService.readAaaStatistics(),
    refetchInterval: 60_000,
  })

  const { data: rangeStats, isLoading: rangeLoading } = useQuery({
    queryKey: ["aaa_statistics_range", rangeDate],
    queryFn: () =>
      AaaStatisticsService.readAaaStatisticsRange({ range_date: rangeDate }),
    enabled: !!rangeDate && protocol !== "radius",
    refetchInterval: 300_000,
  })

  const radiusAuthRangeQuery = useQuery({
    queryKey: ["dashboard_radius_auth_range", start, end],
    queryFn: () =>
      RadiusEventsApi.readAuthEvents(0, 500, "", {
        ...(start ? { start_time: `${start}T00:00:00Z` } : {}),
        ...(end ? { end_time: `${end}T23:59:59Z` } : {}),
      }),
    enabled: isSuperuser && Boolean(rangeDate),
    retry: false,
    refetchInterval: 60_000,
  })

  const radiusAuthTodayQuery = useQuery({
    queryKey: ["dashboard_radius_auth_today", todayStr],
    queryFn: () =>
      RadiusEventsApi.readAuthEvents(0, 500, "", {
        start_time: `${todayStr}T00:00:00Z`,
        end_time: `${todayStr}T23:59:59Z`,
      }),
    enabled: isSuperuser,
    retry: false,
    refetchInterval: 60_000,
  })

  const radiusAcctQuery = useQuery({
    queryKey: ["dashboard_radius_accounting"],
    queryFn: () => RadiusEventsApi.readAccounting(0, 500),
    enabled: isSuperuser,
    retry: false,
    refetchInterval: 60_000,
  })

  const radiusLogsTodayQuery = useQuery({
    queryKey: ["dashboard_radius_logs_today", todayStr],
    queryFn: () => RadiusLogsApi.readLogs(0, 500, todayStr),
    enabled: isSuperuser,
    retry: false,
    refetchInterval: 60_000,
  })

  const radiusAuthToday = radiusAuthTodayQuery.data?.data ?? []
  const radiusAuthRange = radiusAuthRangeQuery.data?.data ?? []
  const radiusAccounting = radiusAcctQuery.data?.data ?? []
  const radiusLogsToday = radiusLogsTodayQuery.data?.data ?? []

  // Today's RADIUS KPI metrics
  const radiusTodaySuccess = radiusAuthToday.filter(
    (e) => e.result.toLowerCase() === "accept",
  ).length
  const radiusTodayFail = radiusAuthToday.filter(
    (e) => e.result.toLowerCase() !== "accept",
  ).length
  const radiusTodaySourceIps = new Set(
    radiusAuthToday.map((e) => e.client_ip).filter(Boolean),
  ).size
  const radiusTodayNasIps = new Set(
    radiusAuthToday.map((e) => e.nas_ip).filter(Boolean),
  ).size

  const tacacsTodaySuccess = stats?.today_successful_logins ?? 0
  const tacacsTodayFail = stats?.today_failed_logins ?? 0
  const tacacsTodaySourceIps = stats?.today_unique_user_source_ip_count ?? 0
  const tacacsTodayNasIps = stats?.today_unique_nas_ip_count ?? 0

  const kpiSuccess =
    protocol === "tacacs"
      ? tacacsTodaySuccess
      : protocol === "radius"
        ? radiusTodaySuccess
        : tacacsTodaySuccess + radiusTodaySuccess

  const kpiFail =
    protocol === "tacacs"
      ? tacacsTodayFail
      : protocol === "radius"
        ? radiusTodayFail
        : tacacsTodayFail + radiusTodayFail

  const kpiSourceIps =
    protocol === "tacacs"
      ? tacacsTodaySourceIps
      : protocol === "radius"
        ? radiusTodaySourceIps
        : tacacsTodaySourceIps + radiusTodaySourceIps

  const kpiNasIps =
    protocol === "tacacs"
      ? tacacsTodayNasIps
      : protocol === "radius"
        ? radiusTodayNasIps
        : tacacsTodayNasIps + radiusTodayNasIps

  const handleRefresh = () => {
    queryClient.invalidateQueries({ queryKey: ["aaa_statistics"] })
    queryClient.invalidateQueries({ queryKey: ["tacacs_log_summary_today"] })
    queryClient.invalidateQueries({ queryKey: ["recent_audit_logs"] })
    queryClient.invalidateQueries({ queryKey: ["aaa_statistics_range"] })
    queryClient.invalidateQueries({ queryKey: ["dashboard_last_tacacs_logs"] })
    queryClient.invalidateQueries({ queryKey: ["dashboard_radius_auth_range"] })
    queryClient.invalidateQueries({ queryKey: ["dashboard_radius_auth_today"] })
    queryClient.invalidateQueries({ queryKey: ["dashboard_radius_accounting"] })
    queryClient.invalidateQueries({ queryKey: ["dashboard_radius_logs_today"] })
    queryClient.invalidateQueries({ queryKey: ["dashboard_last_radius_auth"] })
    queryClient.invalidateQueries({
      queryKey: ["dashboard_last_radius_device_logs"],
    })
    queryClient.invalidateQueries({ queryKey: ["radius_service_status"] })
  }

  const chartsLoading =
    (protocol !== "radius" && rangeLoading) ||
    (protocol !== "tacacs" && isSuperuser && radiusAuthRangeQuery.isLoading)

  // Build Top 5 pie data according to protocol filter
  const { pieSuccessByUser, pieSuccessByIp, pieSuccessByNas, pieFailedByUser } =
    useMemo(() => {
      const userSuccessMap = new Map<string, number>()
      const ipSuccessMap = new Map<string, number>()
      const nasSuccessMap = new Map<string, number>()
      const userFailMap = new Map<string, number>()

      if (protocol !== "radius" && rangeStats) {
        for (const u of rangeStats.authentication_success_count_by_user ?? []) {
          const k = String((u as any).username ?? "")
          userSuccessMap.set(
            k,
            (userSuccessMap.get(k) ?? 0) +
              Number((u as any).success_count ?? 0),
          )
        }
        for (const u of rangeStats.authentication_success_count_by_user_source_ip ??
          []) {
          const k = String((u as any).user_source_ip ?? "")
          ipSuccessMap.set(
            k,
            (ipSuccessMap.get(k) ?? 0) + Number((u as any).success_count ?? 0),
          )
        }
        for (const u of rangeStats.authentication_success_count_by_nas_ip ??
          []) {
          const k = String((u as any).nas_ip ?? "")
          nasSuccessMap.set(
            k,
            (nasSuccessMap.get(k) ?? 0) + Number((u as any).success_count ?? 0),
          )
        }
        for (const u of rangeStats.authentication_failed_count_by_user ?? []) {
          const k = String((u as any).username ?? "")
          userFailMap.set(
            k,
            (userFailMap.get(k) ?? 0) + Number((u as any).fail_count ?? 0),
          )
        }
      }

      if (protocol !== "tacacs" && isSuperuser) {
        for (const ev of radiusAuthRange) {
          const isAccept = ev.result.toLowerCase() === "accept"
          if (isAccept) {
            userSuccessMap.set(
              ev.username,
              (userSuccessMap.get(ev.username) ?? 0) + 1,
            )
            if (ev.client_ip) {
              ipSuccessMap.set(
                ev.client_ip,
                (ipSuccessMap.get(ev.client_ip) ?? 0) + 1,
              )
            }
            if (ev.nas_ip) {
              nasSuccessMap.set(
                ev.nas_ip,
                (nasSuccessMap.get(ev.nas_ip) ?? 0) + 1,
              )
            }
          } else {
            userFailMap.set(
              ev.username,
              (userFailMap.get(ev.username) ?? 0) + 1,
            )
          }
        }
      }

      return {
        pieSuccessByUser: topNMap(userSuccessMap, CHART_COLORS),
        pieSuccessByIp: topNMap(ipSuccessMap, CHART_COLORS),
        pieSuccessByNas: topNMap(nasSuccessMap, CHART_COLORS),
        pieFailedByUser: topNMap(userFailMap, FAIL_COLORS),
      }
    }, [protocol, rangeStats, radiusAuthRange, isSuperuser])

  const trendData = useMemo(
    () =>
      buildCombinedTrendData(
        rangeStats,
        radiusAuthRange,
        radiusAccounting,
        protocol,
        start,
        end,
      ),
    [rangeStats, radiusAuthRange, radiusAccounting, protocol, start, end],
  )
  const trendEmpty = trendData.length === 0

  const activeSeries =
    protocol === "tacacs"
      ? TACACS_TREND_SERIES
      : protocol === "radius"
        ? RADIUS_TREND_SERIES
        : [...TACACS_TREND_SERIES, ...(isSuperuser ? RADIUS_TREND_SERIES : [])]

  return (
    <Container maxW="full" py={8}>
      <Flex
        justify="space-between"
        align="flex-start"
        mb={6}
        gap={4}
        wrap="wrap"
      >
        <PageHeader
          title="Security & Analytics Dashboard"
          description="Unified TACACS+ and RADIUS security metrics, AAA trends, configuration overview, and live audit logs."
          icon={FiTrendingUp}
        />
        <Flex align="center" gap={3} pt={{ base: 0, md: 6 }} wrap="wrap">
          {/* Protocol Filter */}
          <HStack
            gap={1}
            p={1}
            bg="bg.muted"
            borderRadius="lg"
            borderWidth="1px"
          >
            {(["all", "tacacs", "radius"] as ProtocolFilter[]).map((p) => (
              <Button
                key={p}
                size="xs"
                variant={protocol === p ? "solid" : "ghost"}
                colorPalette={
                  protocol === p ? (p === "radius" ? "blue" : "teal") : "gray"
                }
                onClick={() => setProtocol(p)}
              >
                {PROTOCOL_LABELS[p]}
              </Button>
            ))}
          </HStack>

          {dataUpdatedAt > 0 && (
            <Flex color="fg.muted" fontSize="xs" align="center" gap={1}>
              <FiClock />
              <Text>
                Updated{" "}
                {new Date(dataUpdatedAt).toLocaleTimeString("en-US", {
                  hour12: false,
                })}
              </Text>
            </Flex>
          )}
          <IconButton
            variant="outline"
            size="sm"
            aria-label="Refresh dashboard"
            onClick={handleRefresh}
            loading={isFetching}
            colorPalette="teal"
          >
            <FiRefreshCw />
          </IconButton>
        </Flex>
      </Flex>

      <Grid
        templateColumns={{
          base: "1fr",
          lg: protocol === "all" && isSuperuser ? "repeat(2, 1fr)" : "1fr",
        }}
        gap={3}
        mb={4}
      >
        {protocol !== "radius" && (
          <GridItem>
            <ProtocolSyncBanner protocol="tacacs" compact />
          </GridItem>
        )}
        {protocol !== "tacacs" && isSuperuser && (
          <GridItem>
            <ProtocolSyncBanner protocol="radius" compact />
          </GridItem>
        )}
      </Grid>

      {isLoading ? (
        <Flex justify="center" align="center" height="50vh">
          <Spinner size="xl" />
        </Flex>
      ) : error ? (
        <Box p={4} borderWidth="1px" borderRadius="lg" borderColor="red.200">
          <Text color="red.500">
            Error fetching statistics: {error.message}
          </Text>
        </Box>
      ) : (
        <Grid
          templateColumns={{
            base: "1fr",
            sm: "repeat(2, 1fr)",
            md: "repeat(4, 1fr)",
          }}
          gap={6}
        >
          {/* 1. AAA today stat cards */}
          <GridItem>
            <StatCard
              label="Today Auth Success"
              value={kpiSuccess}
              tacacsValue={tacacsTodaySuccess}
              radiusValue={radiusTodaySuccess}
              protocolFilter={protocol}
              highlight="success"
            />
          </GridItem>
          <GridItem>
            <StatCard
              label="Today Auth Failed"
              value={kpiFail}
              tacacsValue={tacacsTodayFail}
              radiusValue={radiusTodayFail}
              protocolFilter={protocol}
              highlight="danger"
            />
          </GridItem>
          <GridItem>
            <StatCard
              label="Unique Source IPs"
              value={kpiSourceIps}
              tacacsValue={tacacsTodaySourceIps}
              radiusValue={radiusTodaySourceIps}
              protocolFilter={protocol}
            />
          </GridItem>
          <GridItem>
            <StatCard
              label="Unique NAS IPs"
              value={kpiNasIps}
              tacacsValue={tacacsTodayNasIps}
              radiusValue={radiusTodayNasIps}
              protocolFilter={protocol}
            />
          </GridItem>

          {/* 2. Today's AAA log summary (auth + authz + acct) */}
          <TodayLogSummary
            protocol={protocol}
            radiusAuthToday={radiusAuthToday}
            radiusLogsToday={radiusLogsToday}
            radiusAcctSessions={radiusAccounting}
            isSuperuser={isSuperuser}
          />

          {/* 3. Configuration overview (TACACS + RADIUS) */}
          <ConfigOverview protocol={protocol} isSuperuser={isSuperuser} />

          {/* 4. Top 5 & Trend section header with filter */}
          <GridItem colSpan={{ base: 1, sm: 2, md: 4 }}>
            <Box p={4} borderWidth="1px" borderRadius="lg" bg="bg.subtle">
              <Flex
                align="center"
                justify="space-between"
                flexWrap="wrap"
                gap={3}
              >
                <Box>
                  <Heading size="sm">Top 5 Activity & AAA Trends</Heading>
                  <Text fontSize="xs" color="fg.muted" mt={0.5}>
                    {PROTOCOL_LABELS[protocol]} ·{" "}
                    {filterMode === "custom" && customStart && customEnd
                      ? `${customStart} → ${customEnd}`
                      : filterMode === "custom"
                        ? "Select start and end date"
                        : FILTER_LABELS[filterMode]}
                  </Text>
                </Box>
                <FilterBar
                  mode={filterMode}
                  onMode={setFilterMode}
                  customStart={customStart}
                  customEnd={customEnd}
                  onCustomStart={setCustomStart}
                  onCustomEnd={setCustomEnd}
                />
              </Flex>
            </Box>
          </GridItem>

          {/* Top 5 pie charts */}
          {chartsLoading ? (
            <GridItem colSpan={{ base: 1, sm: 2, md: 4 }}>
              <Flex justify="center" py={8}>
                <Spinner size="md" />
              </Flex>
            </GridItem>
          ) : (
            <>
              <GridItem>
                <StatPie
                  title="Top 5 Users — Success"
                  data={pieSuccessByUser}
                />
              </GridItem>
              <GridItem>
                <StatPie title="Top 5 Source IPs" data={pieSuccessByIp} />
              </GridItem>
              <GridItem>
                <StatPie title="Top 5 NAS IPs" data={pieSuccessByNas} />
              </GridItem>
              <GridItem>
                <StatPie title="Top 5 Users — Failed" data={pieFailedByUser} />
              </GridItem>
            </>
          )}

          {/* 5. Trend chart */}
          <GridItem colSpan={{ base: 1, sm: 2, md: 4 }}>
            <Box
              p={5}
              bg="bg.panel"
              borderWidth="1px"
              borderRadius="xl"
              shadow="sm"
            >
              <Flex align="center" justify="space-between" mb={4}>
                <Heading size="sm" fontWeight="bold">
                  {TREND_LABEL[filterMode]}
                </Heading>
              </Flex>
              {chartsLoading ? (
                <Flex justify="center" py={8}>
                  <Spinner size="md" />
                </Flex>
              ) : trendEmpty ? (
                <Flex
                  direction="column"
                  align="center"
                  justify="center"
                  h="220px"
                  gap={3}
                >
                  <Box
                    p={3.5}
                    bg="bg.muted"
                    borderRadius="full"
                    color="fg.subtle"
                  >
                    <FiTrendingUp fontSize="24px" />
                  </Box>
                  <Text color="fg.muted" fontSize="sm" fontWeight="semibold">
                    No trend data
                  </Text>
                  <Text color="fg.subtle" fontSize="xs">
                    Statistics aggregate periodically — try a wider range
                  </Text>
                </Flex>
              ) : (
                <ResponsiveContainer width="100%" height={300}>
                  <LineChart
                    data={trendData}
                    margin={{ top: 10, right: 20, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                    <YAxis tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Legend />
                    {activeSeries.map(({ key, color }) => (
                      <Line
                        key={key}
                        dataKey={key}
                        type="monotone"
                        stroke={`var(--chakra-colors-${color}-500)`}
                        dot={false}
                        activeDot={{ r: 4 }}
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              )}
            </Box>
          </GridItem>

          {/* 6. Latest TACACS & RADIUS Logs */}
          <LatestUnifiedLogs protocol={protocol} isSuperuser={isSuperuser} />

          {/* 7. Recent user activity */}
          <RecentActivity />
        </Grid>
      )}
    </Container>
  )
}
