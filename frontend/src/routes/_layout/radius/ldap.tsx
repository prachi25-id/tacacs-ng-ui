import { Box, Container } from "@chakra-ui/react"
import { createFileRoute } from "@tanstack/react-router"
import { FiDatabase } from "react-icons/fi"
import { PageHeader } from "@/components/Common/PageHeader"
import { ProtocolSyncBanner } from "@/components/Common/ProtocolSyncBanner"
import { RadiusLdapPanel } from "@/components/Radius/RadiusLdapPanel"

export const Route = createFileRoute("/_layout/radius/ldap")({
  component: LdapIntegrationPage,
})

function LdapIntegrationPage() {
  return (
    <Container maxW="full" pb={8}>
      <PageHeader
        title="RADIUS LDAP Integration"
        description="Configure a direct LDAP connection for the RADIUS engine, independent of TACACS LDAP configuration."
        icon={FiDatabase}
      />
      <Box mt={4}>
        <ProtocolSyncBanner protocol="radius" compact />
      </Box>
      <div style={{ marginTop: "24px" }}>
        <RadiusLdapPanel />
      </div>
    </Container>
  )
}
