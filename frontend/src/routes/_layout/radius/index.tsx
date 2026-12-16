import {
  Badge,
  Box,
  Container,
  Flex,
  Heading,
  SimpleGrid,
  Text,
} from "@chakra-ui/react"
import { createFileRoute } from "@tanstack/react-router"
import { FiActivity, FiDatabase, FiServer, FiUsers } from "react-icons/fi"

export const Route = createFileRoute("/_layout/radius/")({
  component: RadiusDashboard,
})

function StatusCard({
  title,
  description,
  icon: Icon,
}: {
  title: string
  description: string
  icon: React.ElementType
}) {
  return (
    <Box p={5} borderWidth="1px" borderRadius="xl" bg="bg.panel">
      <Flex align="center" gap={3} mb={3}>
        <Box color="teal.500">
          <Icon size={22} />
        </Box>
        <Heading size="md">{title}</Heading>
      </Flex>
      <Text color="fg.muted" fontSize="sm">
        {description}
      </Text>
    </Box>
  )
}

function RadiusDashboard() {
  return (
    <Container maxW="full" py={6}>
      <Flex
        justify="space-between"
        align={{ base: "flex-start", md: "center" }}
        direction={{ base: "column", md: "row" }}
        gap={3}
        mb={6}
      >
        <Box>
          <Heading size="xl">RADIUS Dashboard</Heading>
          <Text color="fg.muted" mt={1}>
            Manage authentication, network clients and accounting sessions.
          </Text>
        </Box>
        <Badge colorPalette="orange" px={3} py={1}>
          Not configured
        </Badge>
      </Flex>

      <Box p={5} borderWidth="1px" borderRadius="xl" mb={6}>
        <Flex align="center" gap={3} mb={2}>
          <FiServer size={22} />
          <Heading size="md">RADIUS Engine</Heading>
        </Flex>
        <Text color="fg.muted" fontSize="sm">
          The independent FreeRADIUS service has not been connected yet.
          Configure the engine to begin managing authentication and accounting.
        </Text>
      </Box>

      <SimpleGrid columns={{ base: 1, md: 2, xl: 4 }} gap={4}>
        <StatusCard
          title="NAS Clients"
          description="Manage switches, routers and other RADIUS clients."
          icon={FiServer}
        />
        <StatusCard
          title="Users & Groups"
          description="Manage RADIUS identities, groups and access attributes."
          icon={FiUsers}
        />
        <StatusCard
          title="Authentication"
          description="Review successful and rejected authentication requests."
          icon={FiActivity}
        />
        <StatusCard
          title="Accounting"
          description="Review session start, interim and stop records."
          icon={FiDatabase}
        />
      </SimpleGrid>
    </Container>
  )
}
