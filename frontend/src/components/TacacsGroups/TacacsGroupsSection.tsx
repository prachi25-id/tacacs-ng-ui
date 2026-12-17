import {
  Badge,
  Box,
  Button,
  EmptyState,
  Flex,
  HStack,
  Table,
  Text,
  VStack,
} from "@chakra-ui/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { FiRefreshCw, FiSearch, FiUsers } from "react-icons/fi"

import { TacacsGroupsService } from "@/client"
import { ProtocolSyncApi } from "@/client/protocol-sync"
import { PageSizeSelect } from "@/components/Common/PageSizeSelect"
import { SearchBox } from "@/components/Common/SearchBox"
import { TacacsGroupActionsMenu } from "@/components/Common/TacacsGroupActionsMenu"
import PendingTacacsGroups from "@/components/Pending/PendingTacacsGroups"
import AddTacacsGroup from "@/components/TacacsGroups/AddTacacsGroup"
import {
  PaginationItems,
  PaginationNextTrigger,
  PaginationPageText,
  PaginationPrevTrigger,
  PaginationRoot,
} from "@/components/ui/pagination.tsx"
import useAuth from "@/hooks/useAuth"
import useCustomToast from "@/hooks/useCustomToast"
import { extractErrorMessage } from "@/utils"

const DEFAULT_PER_PAGE = 10

interface TacacsGroupsSectionProps {
  page: number
  search?: string
  onPageChange: (page: number) => void
  onSearchChange: (search: string) => void
}

export function TacacsGroupsSection({
  page,
  search,
  onPageChange,
  onSearchChange,
}: TacacsGroupsSectionProps) {
  const [perPage, setPerPage] = useState(DEFAULT_PER_PAGE)
  const { user: currentUser } = useAuth()
  const queryClient = useQueryClient()
  const { showSuccessToast, showErrorToast } = useCustomToast()

  const syncLdapMutation = useMutation({
    mutationFn: () => ProtocolSyncApi.syncTacacsLdap(),
    onSuccess: async (res) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["tacacs_groups"] }),
        queryClient.invalidateQueries({ queryKey: ["protocol_sync_status"] }),
      ])
      showSuccessToast(
        res.created_count > 0 || res.deleted_count > 0
          ? `LDAP sync complete: ${res.created_count} added, ${res.retained_count} retained, ${res.deleted_count} removed.`
          : `All ${res.retained_count} LDAP group(s) are already in sync.`,
      )
    },
    onError: (err) => {
      showErrorToast(extractErrorMessage(err))
    },
  })

  const { data, isLoading, isPlaceholderData } = useQuery({
    queryFn: () =>
      TacacsGroupsService.readTacacsGroups({
        skip: (page - 1) * perPage,
        limit: perPage,
        search,
      }),
    queryKey: ["tacacs_groups", { page, search, perPage }],
    placeholderData: (prevData) => prevData,
  })

  const tacacs_groups = data?.data ?? []
  const count = data?.count ?? 0

  return (
    <>
      <Flex mt={4} align="center" justify="space-between" gap={4} wrap="wrap">
        <HStack gap={2} wrap="wrap">
          <AddTacacsGroup />
          {currentUser?.is_superuser && (
            <Button
              variant="outline"
              onClick={() => syncLdapMutation.mutate()}
              loading={syncLdapMutation.isPending}
            >
              <FiRefreshCw />
              Sync from LDAP
            </Button>
          )}
        </HStack>
        <SearchBox
          initialValue={search}
          onSearch={onSearchChange}
          placeholder="Search by group name, description..."
        />
      </Flex>

      {isLoading ? (
        <PendingTacacsGroups />
      ) : tacacs_groups.length === 0 ? (
        <EmptyState.Root>
          <EmptyState.Content>
            <EmptyState.Indicator>
              <FiSearch />
            </EmptyState.Indicator>
            <VStack textAlign="center">
              <EmptyState.Title>No TACACS groups found</EmptyState.Title>
              <EmptyState.Description>
                Add a new TACACS group to get started
              </EmptyState.Description>
            </VStack>
          </EmptyState.Content>
        </EmptyState.Root>
      ) : (
        <>
          <Box
            borderWidth="1px"
            borderRadius="xl"
            overflow="hidden"
            bg="bg.panel"
            mt={6}
            shadow="sm"
          >
            <Table.Root
              size={{ base: "sm", md: "md" }}
              tableLayout="fixed"
              w="full"
            >
              <Table.Header bg="bg.muted">
                <Table.Row>
                  <Table.ColumnHeader w="30%">Group Name</Table.ColumnHeader>
                  <Table.ColumnHeader w="15%">Generate</Table.ColumnHeader>
                  <Table.ColumnHeader w="35%">Description</Table.ColumnHeader>
                  <Table.ColumnHeader w="12%">Last Updated</Table.ColumnHeader>
                  <Table.ColumnHeader w="8%">Actions</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {tacacs_groups.map((tacacs_group) => (
                  <Table.Row
                    key={tacacs_group.id}
                    opacity={isPlaceholderData ? 0.5 : 1}
                    _hover={{ bg: "bg.muted/50" }}
                    transition="background 0.2s"
                  >
                    <Table.Cell fontWeight="medium" truncate>
                      <HStack gap={2} truncate>
                        <FiUsers style={{ flexShrink: 0, color: "gray" }} />
                        <Text as="span" truncate>
                          {tacacs_group.group_name}
                        </Text>
                      </HStack>
                    </Table.Cell>
                    <Table.Cell>
                      <Badge
                        colorPalette={
                          tacacs_group.generate_config ? "green" : "red"
                        }
                        variant="subtle"
                        size="sm"
                      >
                        {tacacs_group.generate_config ? "Yes" : "No"}
                      </Badge>
                    </Table.Cell>
                    <Table.Cell
                      color={!tacacs_group.description ? "gray" : "inherit"}
                      truncate
                    >
                      {tacacs_group.description || "N/A"}
                    </Table.Cell>
                    <Table.Cell fontSize="sm" color="fg.muted">
                      {new Date(tacacs_group.updated_at).toLocaleString(
                        "en-US",
                        {
                          hour12: false,
                        },
                      )}
                    </Table.Cell>
                    <Table.Cell>
                      <TacacsGroupActionsMenu tacacs_group={tacacs_group} />
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </Box>
          <Flex justifyContent="space-between" align="center" mt={4}>
            <PageSizeSelect
              value={perPage}
              onChange={(n) => {
                setPerPage(n)
                onPageChange(1)
              }}
            />
            <PaginationRoot
              count={count}
              pageSize={perPage}
              onPageChange={({ page: nextPage }) => onPageChange(nextPage)}
            >
              <Flex align="center" gap={4}>
                <PaginationPageText
                  format="long"
                  color="fg.muted"
                  fontSize="sm"
                />
                <Flex>
                  <PaginationPrevTrigger />
                  <PaginationItems />
                  <PaginationNextTrigger />
                </Flex>
              </Flex>
            </PaginationRoot>
          </Flex>
        </>
      )}
    </>
  )
}
