import { Badge, Box, Container, Tabs, Text } from "@chakra-ui/react"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { FiFolder } from "react-icons/fi"
import { z } from "zod"

import { PageHeader } from "@/components/Common/PageHeader"
import { ProtocolSyncBanner } from "@/components/Common/ProtocolSyncBanner"
import { RadiusGroupsSection } from "@/components/Radius/RadiusGroupsSection"
import { TacacsGroupsSection } from "@/components/TacacsGroups/TacacsGroupsSection"
import useAuth from "@/hooks/useAuth"

const groupsSearchSchema = z.object({
  tab: z.enum(["tacacs", "radius"]).catch("tacacs"),
  page: z.number().catch(1),
  search: z.string().optional(),
})

export const Route = createFileRoute("/_layout/groups")({
  component: GroupsPage,
  validateSearch: (search) => groupsSearchSchema.parse(search),
})

function GroupsPage() {
  const { user: currentUser } = useAuth()
  const navigate = useNavigate({ from: Route.fullPath })
  const { tab, page, search } = Route.useSearch()

  const handleTabChange = (nextTab: string) => {
    navigate({
      to: "/groups",
      search: (prev) => ({
        ...prev,
        tab: nextTab === "radius" ? "radius" : "tacacs",
        page: 1,
      }),
    })
  }

  const handleSearch = (val: string) => {
    navigate({
      to: "/groups",
      search: (prev) => ({ ...prev, page: 1, search: val || undefined }),
    })
  }

  const handlePageChange = (nextPage: number) => {
    navigate({
      to: "/groups",
      search: (prev) => ({ ...prev, page: nextPage }),
    })
  }

  return (
    <Container maxW="full">
      <PageHeader
        title="Groups Management"
        description="Manage TACACS+ authorization groups (with Profile mapping) and local RADIUS groups."
        icon={FiFolder}
      />

      <Box mt={4}>
        <ProtocolSyncBanner
          protocol={tab === "radius" ? "radius" : "tacacs"}
          compact
        />
      </Box>

      <Tabs.Root
        value={tab}
        onValueChange={({ value }) => handleTabChange(value)}
        mt={6}
        variant="enclosed"
      >
        <Tabs.List>
          <Tabs.Trigger value="tacacs" gap={2}>
            TACACS+ Groups
            <Badge size="xs" colorPalette="teal" variant="subtle">
              TACACS
            </Badge>
          </Tabs.Trigger>
          {currentUser?.is_superuser && (
            <Tabs.Trigger value="radius" gap={2}>
              RADIUS Groups
              <Badge size="xs" colorPalette="blue" variant="subtle">
                RADIUS
              </Badge>
            </Tabs.Trigger>
          )}
        </Tabs.List>

        <Tabs.Content value="tacacs">
          <TacacsGroupsSection
            page={page}
            search={search}
            onPageChange={handlePageChange}
            onSearchChange={handleSearch}
          />
        </Tabs.Content>

        {currentUser?.is_superuser && (
          <Tabs.Content value="radius">
            <Box pt={2}>
              <Text fontSize="sm" color="fg.muted" mb={2}>
                Local RADIUS groups stored in the platform database. To assign
                users, memberships, and reply attributes together, open{" "}
                <strong>Config → Local Users → RADIUS Local Users</strong>.
              </Text>
              <RadiusGroupsSection />
            </Box>
          </Tabs.Content>
        )}
      </Tabs.Root>
    </Container>
  )
}
