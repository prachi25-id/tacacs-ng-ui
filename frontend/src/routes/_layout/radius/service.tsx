import {
  Badge,
  Box,
  Button,
  Container,
  Heading,
  HStack,
  Spinner,
  Text,
  VStack,
} from "@chakra-ui/react"
import { createFileRoute } from "@tanstack/react-router"
import { useCallback, useEffect, useState } from "react"
import { apiBaseUrl } from "@/api"

export const Route = createFileRoute("/_layout/radius/service")({
  component: RadiusServicePage,
})

type RadiusStatus = {
  running: boolean
  pid: number | null
  uptime: string | null
  config_valid: boolean
  active_sessions: number
  total_nas_clients: number
  message: string | null
}

type ValidationResult = {
  valid: boolean
  output: string
  error: string | null
}

const API = `${apiBaseUrl()}/api/v1/radius/service`

function authHeader() {
  return { Authorization: `Bearer ${localStorage.getItem("access_token")}` }
}

function RadiusServicePage() {
  const [status, setStatus] = useState<RadiusStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [validation, setValidation] = useState<ValidationResult | null>(null)

  const loadStatus = useCallback(async () => {
    try {
      const response = await fetch(`${API}/status`, {
        headers: authHeader(),
      })
      if (!response.ok) {
        throw new Error(`Status request failed (${response.status})`)
      }
      const data = (await response.json()) as RadiusStatus
      setStatus(data)
      setError("")
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load RADIUS status",
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadStatus()
    const timer = window.setInterval(() => void loadStatus(), 10000)
    return () => window.clearInterval(timer)
  }, [loadStatus])

  const validateConfig = async () => {
    setBusy(true)
    setNotice("")
    setError("")
    setValidation(null)

    try {
      const response = await fetch(`${API}/validate`, {
        method: "POST",
        headers: authHeader(),
      })
      const data = (await response.json()) as ValidationResult

      if (!response.ok) {
        throw new Error(data.error || "Configuration validation failed")
      }

      setValidation(data)
      setNotice(
        data.valid
          ? "Configuration validation passed."
          : "Configuration validation failed.",
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : "Validation request failed")
    } finally {
      setBusy(false)
    }
  }

  const reloadService = async () => {
    if (
      !window.confirm(
        "Apply the saved RADIUS configuration and restart FreeRADIUS?",
      )
    ) {
      return
    }

    setBusy(true)
    setNotice("")
    setError("")

    try {
      const response = await fetch(`${API}/reload`, {
        method: "POST",
        headers: authHeader(),
      })
      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.detail || "RADIUS reload failed")
      }

      setNotice(data.message || "RADIUS configuration applied.")
      await loadStatus()
    } catch (err) {
      setError(err instanceof Error ? err.message : "RADIUS reload failed")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Container maxW="full" py={6}>
      <HStack justify="space-between" mb={2}>
        <Heading size="lg">Service Management</Heading>
        <Button size="sm" variant="outline" onClick={() => void loadStatus()}>
          Refresh
        </Button>
      </HStack>

      <Text color="gray.500" mb={6}>
        Monitor FreeRADIUS health, validate configuration and apply saved
        settings.
      </Text>

      <Box borderWidth="1px" borderRadius="lg" p={6}>
        <HStack justify="space-between" mb={4}>
          <Heading size="md">RADIUS service status</Heading>
          {loading ? (
            <Spinner size="sm" />
          ) : status ? (
            <Badge colorPalette={status.running ? "green" : "red"}>
              {status.running ? "Running" : "Stopped"}
            </Badge>
          ) : (
            <Badge colorPalette="gray">Unavailable</Badge>
          )}
        </HStack>
        {error && (
          <Box bg="red.subtle" color="red.fg" p={3} borderRadius="md" mb={4}>
            {error}
          </Box>
        )}

        {notice && (
          <Box bg="blue.subtle" p={3} borderRadius="md" mb={4}>
            {notice}
          </Box>
        )}

        {status && (
          <VStack align="stretch" gap={3}>
            <HStack justify="space-between">
              <Text color="gray.500">Process ID</Text>
              <Text>{status.pid ?? "—"}</Text>
            </HStack>
            <HStack justify="space-between">
              <Text color="gray.500">Uptime</Text>
              <Text>{status.uptime || "—"}</Text>
            </HStack>
            <HStack justify="space-between">
              <Text color="gray.500">Configuration status</Text>
              <Badge colorPalette={status.config_valid ? "green" : "red"}>
                {status.config_valid ? "Valid" : "Invalid"}
              </Badge>
            </HStack>
            <HStack justify="space-between">
              <Text color="gray.500">Active sessions</Text>
              <Text>{status.active_sessions}</Text>
            </HStack>
            <HStack justify="space-between">
              <Text color="gray.500">NAS clients</Text>
              <Text>{status.total_nas_clients}</Text>
            </HStack>
            {status.message && <Text color="gray.500">{status.message}</Text>}
          </VStack>
        )}

        {!loading && !status && !error && (
          <Text color="gray.500">
            No service status information is available.
          </Text>
        )}

        <HStack mt={6} gap={3} wrap="wrap">
          <Button onClick={() => void validateConfig()} disabled={busy}>
            Validate Configuration
          </Button>
          <Button
            colorPalette="blue"
            onClick={() => void reloadService()}
            disabled={busy}
          >
            Apply & Reload
          </Button>
        </HStack>
        {validation && (
          <Box mt={4} borderWidth="1px" borderRadius="md" p={3}>
            <Badge colorPalette={validation.valid ? "green" : "red"}>
              {validation.valid ? "Validation passed" : "Validation failed"}
            </Badge>
            <Text mt={2} whiteSpace="pre-wrap" fontSize="sm">
              {validation.error || validation.output}
            </Text>
          </Box>
        )}
      </Box>
    </Container>
  )
}
