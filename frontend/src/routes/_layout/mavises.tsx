import { Box, Container } from "@chakra-ui/react"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { FiKey } from "react-icons/fi"
import { z } from "zod"

import { PageHeader } from "@/components/Common/PageHeader"
import { ProtocolSyncBanner } from "@/components/Common/ProtocolSyncBanner"
import { TacacsLdapPanel } from "@/components/Mavises/TacacsLdapPanel"

const mavisesSearchSchema = z.object({
  page: z.number().catch(1),
  search: z.string().optional(),
})

export const Route = createFileRoute("/_layout/mavises")({
  component: Mavises,
  validateSearch: (search) => mavisesSearchSchema.parse(search),
})

function Mavises() {
  const navigate = useNavigate({ from: Route.fullPath })
  const { page, search } = Route.useSearch()

  const handleSearch = (val: string) => {
    navigate({
      to: "/mavises",
      search: (prev) => ({ ...prev, page: 1, search: val || undefined }),
    })
  }

  const handlePageChange = (nextPage: number) => {
    navigate({
      to: "/mavises",
      search: (prev) => ({ ...prev, page: nextPage }),
    })
  }

  return (
    <Container maxW="full" pb={8}>
      <PageHeader
        title="Mavis Backend Configurations"
        description="Configure and map key-value environment variables for external authentication backends, such as LDAP, Active Directory, and custom MAVIS modules."
        icon={FiKey}
      />
      <Box mt={4}>
        <ProtocolSyncBanner protocol="tacacs" compact />
      </Box>
      <div style={{ marginTop: "24px" }}>
        <TacacsLdapPanel
          page={page}
          search={search}
          onPageChange={handlePageChange}
          onSearchChange={handleSearch}
        />
      </div>
    </Container>
  )
}
