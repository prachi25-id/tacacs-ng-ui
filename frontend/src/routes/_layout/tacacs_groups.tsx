import { Container } from "@chakra-ui/react"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { FiFolder } from "react-icons/fi"
import { z } from "zod"

import { PageHeader } from "@/components/Common/PageHeader"
import { TacacsGroupsSection } from "@/components/TacacsGroups/TacacsGroupsSection"

const tacacs_groupsSearchSchema = z.object({
  page: z.number().catch(1),
  search: z.string().optional(),
})

export const Route = createFileRoute("/_layout/tacacs_groups")({
  component: TacacsGroups,
  validateSearch: (search) => tacacs_groupsSearchSchema.parse(search),
})

function TacacsGroups() {
  const navigate = useNavigate({ from: Route.fullPath })
  const { page, search } = Route.useSearch()

  const handleSearch = (val: string) => {
    navigate({
      to: "/tacacs_groups",
      search: (prev) => ({ ...prev, page: 1, search: val || undefined }),
    })
  }

  const handlePageChange = (nextPage: number) => {
    navigate({
      to: "/tacacs_groups",
      search: (prev) => ({ ...prev, page: nextPage }),
    })
  }

  return (
    <Container maxW="full">
      <PageHeader
        title="TACACS Groups"
        description="Groups serve as templates for user authorizations and exec parameters, which are mapped to Profiles via Ruleset evaluation."
        icon={FiFolder}
      />
      <TacacsGroupsSection
        page={page}
        search={search}
        onPageChange={handlePageChange}
        onSearchChange={handleSearch}
      />
    </Container>
  )
}
