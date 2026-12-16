import {
  Badge,
  Box,
  EmptyState,
  Flex,
  Heading,
  HStack,
  IconButton,
  Table,
  Text,
  VStack,
} from "@chakra-ui/react"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import {
  FiCheck,
  FiCopy,
  FiEye,
  FiEyeOff,
  FiKey,
  FiSearch,
} from "react-icons/fi"

import { MavisesService } from "@/client"
import { MavisActionsMenu } from "@/components/Common/MavisActionsMenu"
import { PageSizeSelect } from "@/components/Common/PageSizeSelect"
import { SearchBox } from "@/components/Common/SearchBox"
import AddMavis from "@/components/Mavises/AddMavis"
import LoadMavisTemplate from "@/components/Mavises/LoadMavisTemplate"
import PreviewMavis from "@/components/Mavises/PreviewMavis"
import PendingMavises from "@/components/Pending/PendingMavises"
import {
  PaginationItems,
  PaginationNextTrigger,
  PaginationPrevTrigger,
  PaginationRoot,
} from "@/components/ui/pagination.tsx"

const DEFAULT_PER_PAGE = 8

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const handleCopy = () => {
    navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  return (
    <IconButton
      variant="ghost"
      size="xs"
      onClick={handleCopy}
      aria-label="Copy ID"
      color="fg.muted"
      _hover={{ color: "teal.fg" }}
    >
      {copied ? <FiCheck color="green" /> : <FiCopy />}
    </IconButton>
  )
}

function ValueCell({
  mavisKey,
  mavisValue,
}: {
  mavisKey: string
  mavisValue: string
}) {
  const isSecret =
    mavisKey.toLowerCase().includes("passwd") ||
    mavisKey.toLowerCase().includes("password") ||
    mavisKey.toLowerCase().includes("secret") ||
    (mavisKey.toLowerCase().includes("key") &&
      !mavisKey.toUpperCase().endsWith("_KEY"))
  const [showSecret, setShowSecret] = useState(false)

  if (isSecret) {
    return (
      <HStack gap={2}>
        <Text fontFamily="mono" fontSize="sm">
          {showSecret ? mavisValue : "••••••••••••"}
        </Text>
        <IconButton
          variant="ghost"
          size="xs"
          onClick={() => setShowSecret(!showSecret)}
          aria-label={showSecret ? "Hide password" : "Show password"}
          color="fg.muted"
          _hover={{ color: "teal.fg" }}
        >
          {showSecret ? <FiEyeOff /> : <FiEye />}
        </IconButton>
      </HStack>
    )
  }

  return (
    <Text fontFamily="mono" fontSize="sm" truncate maxW="sm">
      {mavisValue}
    </Text>
  )
}

interface TacacsLdapPanelProps {
  page: number
  search?: string
  onPageChange: (page: number) => void
  onSearchChange: (search: string) => void
  highlighted?: boolean
}

export function TacacsLdapPanel({
  page,
  search,
  onPageChange,
  onSearchChange,
  highlighted = false,
}: TacacsLdapPanelProps) {
  const [perPage, setPerPage] = useState(DEFAULT_PER_PAGE)

  const { data, isLoading, isPlaceholderData } = useQuery({
    queryFn: () =>
      MavisesService.readMavises({
        skip: (page - 1) * perPage,
        limit: perPage,
        search,
      }),
    queryKey: ["mavises", { page, search, perPage }],
    placeholderData: (prevData) => prevData,
  })

  const mavises = data?.data ?? []
  const count = data?.count ?? 0

  return (
    <Box
      borderWidth="1px"
      borderColor={highlighted ? "teal.500" : "border.subtle"}
      borderRadius="xl"
      p={5}
      bg="bg.panel"
      shadow={highlighted ? "md" : "sm"}
    >
      <Flex justify="space-between" align="center" wrap="wrap" gap={2} mb={2}>
        <HStack gap={2.5}>
          <Box p={2} bg="teal.muted" borderRadius="lg" color="teal.fg">
            <FiKey fontSize="18px" />
          </Box>
          <Box>
            <HStack gap={2}>
              <Heading size="md">TACACS LDAP (MAVIS)</Heading>
              <Badge colorPalette="teal" variant="solid" size="xs">
                TACACS+
              </Badge>
            </HStack>
            <Text color="fg.muted" fontSize="xs">
              Configure MAVIS LDAP/AD environment variables and preview
              generated MAVIS backend configuration.
            </Text>
          </Box>
        </HStack>
        <Badge colorPalette={count > 0 ? "green" : "gray"} variant="subtle">
          {count} {count === 1 ? "variable" : "variables"}
        </Badge>
      </Flex>

      <Flex mt={4} align="center" justify="space-between" gap={3} wrap="wrap">
        <HStack gap={2} wrap="wrap">
          <AddMavis />
          <LoadMavisTemplate />
          <PreviewMavis />
        </HStack>
        <SearchBox
          initialValue={search}
          onSearch={onSearchChange}
          placeholder="Search key, value..."
        />
      </Flex>

      {isLoading ? (
        <PendingMavises />
      ) : mavises.length === 0 ? (
        <EmptyState.Root>
          <EmptyState.Content>
            <EmptyState.Indicator>
              <FiSearch />
            </EmptyState.Indicator>
            <VStack textAlign="center">
              <EmptyState.Title>No MAVIS LDAP variables yet</EmptyState.Title>
              <EmptyState.Description>
                Add a MAVIS entry or use Configure Guide to load an Active
                Directory, OpenLDAP, or FreeIPA template.
              </EmptyState.Description>
            </VStack>
          </EmptyState.Content>
        </EmptyState.Root>
      ) : (
        <>
          <Box
            borderWidth="1px"
            borderRadius="lg"
            overflowX="auto"
            mt={4}
            bg="bg.panel"
          >
            <Table.Root size="sm">
              <Table.Header bg="bg.muted">
                <Table.Row>
                  <Table.ColumnHeader>ID</Table.ColumnHeader>
                  <Table.ColumnHeader>Key</Table.ColumnHeader>
                  <Table.ColumnHeader>Value</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">
                    Actions
                  </Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {mavises.map((mavis) => (
                  <Table.Row
                    key={mavis.id}
                    opacity={isPlaceholderData ? 0.5 : 1}
                    _hover={{ bg: "bg.muted/50" }}
                  >
                    <Table.Cell>
                      <HStack gap={1}>
                        <Text fontFamily="mono" fontSize="xs" color="fg.muted">
                          {mavis.id.substring(0, 8)}...
                        </Text>
                        <CopyButton text={mavis.id} />
                      </HStack>
                    </Table.Cell>
                    <Table.Cell>
                      <Badge
                        variant="subtle"
                        colorPalette="teal"
                        fontFamily="mono"
                        size="sm"
                      >
                        {mavis.mavis_key}
                      </Badge>
                    </Table.Cell>
                    <Table.Cell>
                      <ValueCell
                        mavisKey={mavis.mavis_key}
                        mavisValue={mavis.mavis_value}
                      />
                    </Table.Cell>
                    <Table.Cell textAlign="right">
                      <MavisActionsMenu mavis={mavis} />
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </Box>

          <Flex
            justifyContent="space-between"
            align="center"
            mt={4}
            wrap="wrap"
            gap={2}
          >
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
              page={page}
              onPageChange={({ page: nextPage }) => onPageChange(nextPage)}
            >
              <Flex>
                <PaginationPrevTrigger />
                <PaginationItems />
                <PaginationNextTrigger />
              </Flex>
            </PaginationRoot>
          </Flex>
        </>
      )}
    </Box>
  )
}
