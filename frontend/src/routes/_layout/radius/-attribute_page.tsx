import { Alert, Box, Container } from "@chakra-ui/react"
import { Link } from "@tanstack/react-router"
import { FiKey } from "react-icons/fi"
import { PageHeader } from "@/components/Common/PageHeader"
import { ProtocolSyncBanner } from "@/components/Common/ProtocolSyncBanner"
import { LDAPAttributePanel } from "./-ldap-attribute-panel"

export function RadiusAttributesPage({ kind }: { kind: "check" | "reply" }) {
  const isCheck = kind === "check"

  return (
    <Container maxW="full" pb={8}>
      <PageHeader
        title={isCheck ? "LDAP Check Attributes" : "LDAP Reply Attributes"}
        description={
          isCheck
            ? "Configure authentication check attributes for directory-backed LDAP groups."
            : "Configure RADIUS reply attributes for directory-backed LDAP groups."
        }
        icon={FiKey}
      />

      <Box mt={4}>
        <ProtocolSyncBanner protocol="radius" compact />
      </Box>

      <Alert.Root status="info" mt={5} borderRadius="lg" variant="subtle">
        <Alert.Indicator />
        <Alert.Content>
          <Alert.Title fontSize="sm">
            LDAP Directory Attributes Only
          </Alert.Title>
          <Alert.Description fontSize="xs">
            Local RADIUS user and group reply attributes are managed under{" "}
            <Link
              to={"/radius/users_groups" as any}
              style={{ textDecoration: "underline", fontWeight: 600 }}
            >
              Config → Local Users → RADIUS Local Users
            </Link>
            .
          </Alert.Description>
        </Alert.Content>
      </Alert.Root>

      <LDAPAttributePanel kind={kind} />
    </Container>
  )
}
