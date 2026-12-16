import {
  Alert,
  Badge,
  Box,
  Button,
  Flex,
  HStack,
  Text,
  VStack,
} from "@chakra-ui/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { FiRefreshCw } from "react-icons/fi"

import {
  ProtocolSyncApi,
  type ProtocolSyncStatus,
} from "@/client/protocol-sync"
import useCustomToast from "@/hooks/useCustomToast"
import { extractErrorMessage } from "@/utils"

type ProtocolKind = "tacacs" | "radius"

interface ProtocolSyncBannerProps {
  protocol: ProtocolKind
  compact?: boolean
}

function statusDisplay(status: ProtocolSyncStatus): {
  alertStatus: "success" | "warning" | "error" | "info"
  badgeColor: string
  label: string
} {
  if (status.status === "rolled_back") {
    return {
      alertStatus: "error",
      badgeColor: "orange",
      label: "Rolled Back",
    }
  }
  if (status.status === "validation_failed") {
    return {
      alertStatus: "error",
      badgeColor: "red",
      label: "Validation Failed",
    }
  }
  if (status.status === "reload_failed" || status.status === "error") {
    return {
      alertStatus: "error",
      badgeColor: "red",
      label: "Reload Failed",
    }
  }
  if (status.pending_sync || status.status === "pending") {
    return {
      alertStatus: "warning",
      badgeColor: "yellow",
      label: "Pending Synchronization",
    }
  }
  return {
    alertStatus: "success",
    badgeColor: "green",
    label: "Synchronized",
  }
}

export function ProtocolSyncBanner({
  protocol,
  compact = false,
}: ProtocolSyncBannerProps) {
  const queryClient = useQueryClient()
  const { showSuccessToast, showErrorToast } = useCustomToast()

  const label = protocol === "tacacs" ? "TACACS+" : "RADIUS"

  const syncQuery = useQuery({
    queryKey: ["protocol_sync_status", protocol],
    queryFn: () =>
      protocol === "tacacs"
        ? ProtocolSyncApi.readTacacs()
        : ProtocolSyncApi.readRadius(),
    refetchInterval: 15000,
    retry: false,
  })

  const reloadMutation = useMutation<unknown, Error, void>({
    mutationFn: async () =>
      protocol === "tacacs"
        ? ProtocolSyncApi.syncTacacs()
        : ProtocolSyncApi.syncRadius(),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["protocol_sync_status"] }),
        queryClient.invalidateQueries({ queryKey: ["tacacs_configs"] }),
        queryClient.invalidateQueries({ queryKey: ["radius_service_status"] }),
      ])
      showSuccessToast(`${label} configuration regenerated and reloaded.`)
    },
    onError: async (err: unknown) => {
      await queryClient.invalidateQueries({
        queryKey: ["protocol_sync_status"],
      })
      showErrorToast(extractErrorMessage(err))
    },
  })

  if (syncQuery.isLoading || syncQuery.isError || !syncQuery.data) {
    return null
  }

  const data = syncQuery.data
  const visual = statusDisplay(data)
  const lastSyncText = data.last_synced_at
    ? new Date(data.last_synced_at).toLocaleString()
    : "Never"

  const hasErrorDetails = Boolean(data.error_message || data.validation_error)

  return (
    <Alert.Root
      status={visual.alertStatus}
      variant="subtle"
      borderRadius="lg"
      mb={compact ? 3 : 4}
      py={compact ? 2.5 : 3}
    >
      <Alert.Indicator />
      <Alert.Content flex="1">
        <Flex
          justify="space-between"
          align={{ base: "flex-start", md: "center" }}
          wrap="wrap"
          gap={2}
        >
          <VStack align="start" gap={1} flex="1" minW="240px">
            <HStack wrap="wrap" gap={2}>
              <Alert.Title fontSize="sm">
                {label} Synchronization: {visual.label}
              </Alert.Title>
              <Badge colorPalette={visual.badgeColor} size="sm">
                {visual.label}
              </Badge>
              {data.runtime_available && (
                <Badge
                  colorPalette={data.service_running ? "green" : "red"}
                  variant="outline"
                  size="sm"
                >
                  Daemon: {data.service_running ? "Running" : "Stopped"}
                </Badge>
              )}
              {data.rolled_back && (
                <Badge colorPalette="orange" variant="solid" size="sm">
                  Rollback Active
                </Badge>
              )}
              {data.pending_sync && (
                <Badge colorPalette="yellow" variant="outline" size="sm">
                  Pending Sync
                </Badge>
              )}
            </HStack>

            <Text fontSize="xs" color="fg.muted">
              Last synchronized: <strong>{lastSyncText}</strong>
              {data.last_trigger ? ` • Trigger: ${data.last_trigger}` : ""}
            </Text>

            {hasErrorDetails && (
              <Box
                mt={1}
                p={2}
                borderRadius="md"
                bg="bg.panel"
                borderWidth="1px"
                w="full"
              >
                <Text fontSize="xs" fontWeight="medium" color="red.fg">
                  {data.error_message || data.validation_error}
                </Text>
              </Box>
            )}
          </VStack>

          <Button
            size="xs"
            variant="outline"
            onClick={() => reloadMutation.mutate()}
            loading={reloadMutation.isPending}
            title="Recovery action: regenerate configuration from database, validate, and reload daemon"
          >
            <FiRefreshCw />
            Regenerate &amp; Reload
          </Button>
        </Flex>
      </Alert.Content>
    </Alert.Root>
  )
}
