import {
  Badge,
  Box,
  Button,
  Container,
  Flex,
  Heading,
  HStack,
  Spinner,
  Text,
  VStack,
} from "@chakra-ui/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { useState } from "react"
import {
  FiCheckCircle,
  FiEye,
  FiRefreshCw,
  FiServer,
  FiShield,
} from "react-icons/fi"

import { RadiusServiceApi } from "@/client/radius-service"
import { ProtocolSyncBanner } from "@/components/Common/ProtocolSyncBanner"
import { extractErrorMessage } from "@/utils"

export const Route = createFileRoute("/_layout/radius/server_config")({
  component: ServerConfigPage,
})

function errorMessage(error: unknown) {
  return extractErrorMessage(error)
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <Box borderWidth="1px" borderRadius="lg" p={4} flex="1" minW="150px">
      <Text color="gray.500" fontSize="sm">
        {label}
      </Text>
      <Heading size="lg" mt={2}>
        {value}
      </Heading>
    </Box>
  )
}

function ServerConfigPage() {
  const queryClient = useQueryClient()
  const [preview, setPreview] = useState<Record<string, string> | null>(null)
  const [validation, setValidation] = useState<{
    valid: boolean
    output: string
    error: string | null
  } | null>(null)
  const [actionMessage, setActionMessage] = useState("")

  const statusQuery = useQuery({
    queryKey: ["radius_service_status"],
    queryFn: () => RadiusServiceApi.readStatus(),
    refetchInterval: 10000,
  })

  const previewMutation = useMutation({
    mutationFn: () => RadiusServiceApi.readPreview(),
    onSuccess: (data) => {
      setPreview(data)
      setActionMessage("")
    },
  })

  const validateMutation = useMutation({
    mutationFn: () => RadiusServiceApi.validate(),
    onSuccess: (data) => {
      setValidation(data)
      setActionMessage("")
    },
  })

  const reloadMutation = useMutation({
    mutationFn: () => RadiusServiceApi.reload(),
    onSuccess: (data) => {
      setActionMessage(data.message || "RADIUS configuration applied.")
      setValidation(null)
      setPreview(null)
      queryClient.invalidateQueries({ queryKey: ["radius_service_status"] })
      queryClient.invalidateQueries({ queryKey: ["protocol_sync_status"] })
    },
    onError: () => {
      queryClient.invalidateQueries({ queryKey: ["protocol_sync_status"] })
    },
  })

  const status = statusQuery.data
  const running = status?.running === true

  const applyConfiguration = () => {
    const confirmed = window.confirm(
      "Apply the saved RADIUS configuration and restart the FreeRADIUS service? Active RADIUS sessions may be interrupted.",
    )
    if (confirmed) {
      setActionMessage("")
      reloadMutation.mutate()
    }
  }

  return (
    <Container maxW="full" py={6}>
      <Flex justify="space-between" align="center" wrap="wrap" gap={3} mb={2}>
        <Box>
          <Heading size="lg">RADIUS Server Configuration</Heading>
          <Text color="gray.500" mt={1}>
            Review, validate, and apply the generated FreeRADIUS configuration.
          </Text>
        </Box>
        <HStack>
          <Badge colorPalette={running ? "green" : "red"} px={3} py={1}>
            {statusQuery.isLoading
              ? "Checking"
              : running
                ? "Running"
                : "Stopped"}
          </Badge>
          <Button
            variant="outline"
            onClick={() => statusQuery.refetch()}
            disabled={statusQuery.isFetching}
          >
            <FiRefreshCw />
            Refresh
          </Button>
        </HStack>
      </Flex>

      <Box mt={4}>
        <ProtocolSyncBanner protocol="radius" />
      </Box>

      <Box borderWidth="1px" borderRadius="lg" p={4} mt={5} mb={5}>
        <Flex align="center" gap={2} mb={3}>
          <FiServer />
          <Heading size="md">Service Health</Heading>
        </Flex>

        {statusQuery.isLoading ? (
          <HStack>
            <Spinner size="sm" />
            <Text>Loading service status...</Text>
          </HStack>
        ) : statusQuery.isError ? (
          <Text color="red.500">{errorMessage(statusQuery.error)}</Text>
        ) : (
          <>
            <Flex gap={3} wrap="wrap">
              <Metric
                label="Service Process"
                value={running ? "Running" : "Stopped"}
              />
              <Metric label="Process ID" value={status?.pid ?? "—"} />
              <Metric label="Uptime" value={status?.uptime ?? "—"} />
              <Metric
                label="Configuration"
                value={status?.config_valid ? "Valid" : "Invalid"}
              />
              <Metric
                label="Active Sessions"
                value={status?.active_sessions ?? 0}
              />
              <Metric
                label="NAS Clients"
                value={status?.total_nas_clients ?? 0}
              />
            </Flex>
            {status?.message && (
              <Text color="gray.500" fontSize="sm" mt={3}>
                {status.message}
              </Text>
            )}
          </>
        )}
      </Box>

      <Box borderWidth="1px" borderRadius="lg" p={4} mb={5}>
        <Heading size="md" mb={2}>
          Configuration Management
        </Heading>
        <Text color="gray.500" fontSize="sm" mb={4}>
          The configuration is generated from your saved NAS Clients, local
          RADIUS users, LDAP integration, and LDAP group attributes. Preview
          does not apply changes to the running server.
        </Text>

        <Flex gap={3} wrap="wrap">
          <Button
            variant="outline"
            onClick={() => previewMutation.mutate()}
            loading={previewMutation.isPending}
          >
            <FiEye />
            Preview Configuration
          </Button>
          <Button
            colorPalette="blue"
            variant="outline"
            onClick={() => {
              setValidation(null)
              validateMutation.mutate()
            }}
            loading={validateMutation.isPending}
          >
            <FiShield />
            Validate Configuration
          </Button>
          <Button
            colorPalette="green"
            onClick={applyConfiguration}
            loading={reloadMutation.isPending}
            disabled={reloadMutation.isPending}
          >
            <FiCheckCircle />
            Apply & Reload
          </Button>
        </Flex>

        {previewMutation.isError && (
          <Text color="red.500" mt={3}>
            {errorMessage(previewMutation.error)}
          </Text>
        )}
        {validateMutation.isError && (
          <Text color="red.500" mt={3}>
            {errorMessage(validateMutation.error)}
          </Text>
        )}
        {reloadMutation.isError && (
          <Text color="red.500" mt={3}>
            {errorMessage(reloadMutation.error)}
          </Text>
        )}
        {actionMessage && (
          <Box mt={4} p={3} borderRadius="md" bg="green.subtle">
            <Text color="green.fg">{actionMessage}</Text>
          </Box>
        )}
      </Box>

      {validation && (
        <Box borderWidth="1px" borderRadius="lg" p={4} mb={5}>
          <HStack mb={2}>
            <Heading size="md">Validation Result</Heading>
            <Badge colorPalette={validation.valid ? "green" : "red"}>
              {validation.valid ? "Valid" : "Invalid"}
            </Badge>
          </HStack>
          <Text whiteSpace="pre-wrap" fontSize="sm">
            {validation.error || validation.output}
          </Text>
        </Box>
      )}

      {preview && (
        <Box borderWidth="1px" borderRadius="lg" p={4}>
          <Heading size="md" mb={1}>
            Generated Configuration Preview
          </Heading>
          <Text color="gray.500" fontSize="sm" mb={4}>
            Sensitive secrets are redacted. These are generated configuration
            files, not editable text fields.
          </Text>

          <VStack align="stretch" gap={4}>
            {Object.entries(preview).map(([filename, content]) => (
              <Box
                key={filename}
                borderWidth="1px"
                borderRadius="md"
                overflow="hidden"
              >
                <Box px={3} py={2} bg="gray.subtle">
                  <Text fontWeight="semibold">{filename}</Text>
                </Box>
                <Box
                  as="pre"
                  p={3}
                  fontSize="xs"
                  fontFamily="mono"
                  whiteSpace="pre"
                  overflowX="auto"
                  maxH="420px"
                  overflowY="auto"
                >
                  {content || "(empty file)"}
                </Box>
              </Box>
            ))}
          </VStack>
        </Box>
      )}
    </Container>
  )
}
