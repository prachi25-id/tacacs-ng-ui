import {
  Badge,
  Box,
  Button,
  ButtonGroup,
  Container,
  DialogActionTrigger,
  DialogTitle,
  Flex,
  HStack,
  Input,
  Table,
  Text,
  VStack,
} from "@chakra-ui/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import { useForm } from "react-hook-form"
import { FiEdit2, FiPlus, FiServer, FiTrash2 } from "react-icons/fi"
import { z } from "zod"
import type { ApiError } from "@/api"
import { type RadiusNasClientPublic, RadiusService } from "@/client"
import { PageHeader } from "@/components/Common/PageHeader"
import { PageSizeSelect } from "@/components/Common/PageSizeSelect"
import { ProtocolSyncBanner } from "@/components/Common/ProtocolSyncBanner"
import { SearchBox } from "@/components/Common/SearchBox"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DialogBody,
  DialogCloseTrigger,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogRoot,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import {
  PaginationItems,
  PaginationNextTrigger,
  PaginationPageText,
  PaginationPrevTrigger,
  PaginationRoot,
} from "@/components/ui/pagination"
import useCustomToast from "@/hooks/useCustomToast"
import { handleError } from "@/utils"

const searchSchema = z.object({
  page: z.number().catch(1),
  search: z.string().optional(),
})

const DEFAULT_PER_PAGE = 10

interface NasClientForm {
  name: string
  ip_address: string
  vendor: string
  description: string
  enabled: boolean
  shared_secret: string
}

function getNasClientsQueryOptions({
  page,
  search,
  perPage,
}: {
  page: number
  search?: string
  perPage: number
}) {
  return {
    queryFn: () =>
      RadiusService.readNasClients({
        skip: (page - 1) * perPage,
        limit: perPage,
        search,
      }),
    queryKey: ["radius_nas_clients", { page, search, perPage }],
  }
}

export const Route = createFileRoute("/_layout/radius/nas_clients")({
  component: NasClientsPage,
  validateSearch: (search) => searchSchema.parse(search),
})

function NasClientDialog({ client }: { client?: RadiusNasClientPublic }) {
  const [isOpen, setIsOpen] = useState(false)
  const queryClient = useQueryClient()
  const { showSuccessToast } = useCustomToast()

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<NasClientForm>({
    mode: "onBlur",
    defaultValues: {
      name: "",
      ip_address: "",
      vendor: "",
      description: "",
      enabled: true,
      shared_secret: "",
    },
  })

  useEffect(() => {
    if (isOpen) {
      reset({
        name: client?.name ?? "",
        ip_address: client?.ip_address ?? "",
        vendor: client?.vendor ?? "",
        description: client?.description ?? "",
        enabled: client?.enabled ?? true,
        shared_secret: "",
      })
    }
  }, [isOpen, client, reset])

  const mutation = useMutation({
    mutationFn: async (data: NasClientForm) => {
      if (client) {
        return RadiusService.updateNasClient({
          client_id: client.id,
          radiusNasClientUpdate: {
            name: data.name,
            ip_address: data.ip_address,
            vendor: data.vendor || null,
            description: data.description || null,
            enabled: data.enabled,
            ...(data.shared_secret
              ? { shared_secret: data.shared_secret }
              : {}),
          },
        })
      }

      return RadiusService.createNasClient({
        radiusNasClientCreate: {
          name: data.name,
          ip_address: data.ip_address,
          vendor: data.vendor || undefined,
          description: data.description || undefined,
          enabled: data.enabled,
          shared_secret: data.shared_secret,
        },
      })
    },
    onSuccess: () => {
      showSuccessToast(
        client
          ? "NAS client updated successfully."
          : "NAS client created successfully.",
      )
      reset()
      setIsOpen(false)
    },
    onError: (error: ApiError) => handleError(error),
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: ["radius_nas_clients"],
      })
    },
  })

  const onSubmit = async (data: NasClientForm) => {
    try {
      await mutation.mutateAsync(data)
    } catch {
      // Error is displayed by the mutation's onError handler.
    }
  }

  return (
    <DialogRoot
      size="lg"
      placement="center"
      open={isOpen}
      onOpenChange={({ open }) => setIsOpen(open)}
    >
      <DialogTrigger asChild>
        {client ? (
          <Button size="sm" variant="ghost">
            <FiEdit2 />
            Edit
          </Button>
        ) : (
          <Button my={4}>
            <FiPlus />
            Add NAS Client
          </Button>
        )}
      </DialogTrigger>

      <DialogContent>
        <form onSubmit={handleSubmit(onSubmit)}>
          <DialogHeader>
            <DialogTitle>
              {client ? "Edit NAS Client" : "Add NAS Client"}
            </DialogTitle>
          </DialogHeader>

          <DialogBody>
            <Text color="fg.muted" fontSize="sm" mb={4}>
              Configure a network device that is allowed to send RADIUS requests
              to this server.
            </Text>

            <VStack gap={4} align="stretch">
              <Field
                label="Client Name"
                required
                invalid={!!errors.name}
                errorText={errors.name?.message}
              >
                <Input
                  {...register("name", {
                    required: "Client name is required.",
                  })}
                  placeholder="e.g. Core-Switch"
                />
              </Field>

              <Field
                label="IP Address"
                required
                invalid={!!errors.ip_address}
                errorText={errors.ip_address?.message}
                helperText="Enter the NAS IP address, not a CIDR range."
              >
                <Input
                  {...register("ip_address", {
                    required: "IP address is required.",
                    validate: (value) =>
                      /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/.test(
                        value,
                      ) ||
                      /^[0-9a-fA-F:]+$/.test(value) ||
                      "Enter a valid IPv4 or IPv6 address.",
                  })}
                  placeholder="192.168.1.80"
                />
              </Field>

              <Field label="Vendor">
                <Input
                  {...register("vendor")}
                  placeholder="e.g. Aruba, Cisco, Juniper"
                />
              </Field>

              <Field label="Description">
                <Input
                  {...register("description")}
                  placeholder="Optional notes about this device"
                />
              </Field>

              <Field
                label={
                  client ? "Replace Shared Secret (optional)" : "Shared Secret"
                }
                required={!client}
                invalid={!!errors.shared_secret}
                errorText={errors.shared_secret?.message}
                helperText={
                  client
                    ? "Leave blank to keep the existing secret. Enter a value only when rotating it."
                    : "This secret must match the secret configured on the network device."
                }
              >
                <Input
                  {...register("shared_secret", {
                    required: client ? false : "Shared secret is required.",
                    minLength: {
                      value: 8,
                      message: "Use at least 8 characters.",
                    },
                  })}
                  type="password"
                  autoComplete="new-password"
                  placeholder={
                    client
                      ? "Leave blank to keep current secret"
                      : "Enter shared secret"
                  }
                />
              </Field>

              <Checkbox
                checked={watch("enabled")}
                onCheckedChange={({ checked }) =>
                  setValue("enabled", checked === true)
                }
              >
                Enable this NAS client
              </Checkbox>
            </VStack>
          </DialogBody>

          <DialogFooter gap={2}>
            <ButtonGroup>
              <DialogActionTrigger asChild>
                <Button
                  variant="subtle"
                  colorPalette="gray"
                  disabled={isSubmitting}
                >
                  Cancel
                </Button>
              </DialogActionTrigger>
              <Button
                type="submit"
                loading={isSubmitting}
                disabled={isSubmitting}
              >
                Save
              </Button>
            </ButtonGroup>
          </DialogFooter>
        </form>
        <DialogCloseTrigger />
      </DialogContent>
    </DialogRoot>
  )
}

function DeleteNasClient({ client }: { client: RadiusNasClientPublic }) {
  const [isOpen, setIsOpen] = useState(false)
  const queryClient = useQueryClient()
  const { showSuccessToast, showErrorToast } = useCustomToast()

  const mutation = useMutation({
    mutationFn: () => RadiusService.deleteNasClient({ client_id: client.id }),
    onSuccess: () => {
      showSuccessToast("NAS client deleted successfully.")
      setIsOpen(false)
    },
    onError: () => {
      showErrorToast("Unable to delete NAS client.")
    },
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: ["radius_nas_clients"],
      })
    },
  })

  return (
    <DialogRoot
      size="md"
      placement="center"
      role="alertdialog"
      open={isOpen}
      onOpenChange={({ open }) => setIsOpen(open)}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" colorPalette="red">
          <FiTrash2 />
          Delete
        </Button>
      </DialogTrigger>

      <DialogContent>
        <DialogCloseTrigger />
        <DialogHeader>
          <DialogTitle>Delete NAS Client</DialogTitle>
        </DialogHeader>

        <DialogBody>
          <Text mb={3}>
            Are you sure you want to permanently delete this NAS client?
          </Text>
          <Badge colorPalette="blue">{client.name}</Badge>
          <Text color="fg.muted" fontSize="sm" mt={2}>
            {client.ip_address}
          </Text>
        </DialogBody>

        <DialogFooter gap={2}>
          <DialogActionTrigger asChild>
            <Button variant="subtle" colorPalette="gray">
              Cancel
            </Button>
          </DialogActionTrigger>
          <Button
            colorPalette="red"
            loading={mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </DialogRoot>
  )
}

function NasClientsTable() {
  const navigate = useNavigate({ from: Route.fullPath })
  const { page, search } = Route.useSearch()
  const [perPage, setPerPage] = useState(DEFAULT_PER_PAGE)

  const { data, isLoading, isPlaceholderData, isError } = useQuery({
    ...getNasClientsQueryOptions({ page, search, perPage }),
    placeholderData: (previousData) => previousData,
  })

  const clients = data?.data ?? []
  const count = data?.count ?? 0

  const setPage = (nextPage: number) => {
    navigate({
      to: "/radius/nas_clients",
      search: (previous) => ({ ...previous, page: nextPage }),
    })
  }

  if (isError) {
    return (
      <Text color="red.500" mt={6}>
        Unable to load NAS clients. Check the API connection and try again.
      </Text>
    )
  }

  return (
    <>
      <Table.Root
        mt={6}
        size={{ base: "sm", md: "md" }}
        tableLayout="fixed"
        w="full"
        borderWidth="1px"
        borderRadius="xl"
        overflow="hidden"
      >
        <Table.Header bg="bg.muted">
          <Table.Row>
            <Table.ColumnHeader w="19%">Client</Table.ColumnHeader>
            <Table.ColumnHeader w="17%">IP Address</Table.ColumnHeader>
            <Table.ColumnHeader w="13%">Vendor</Table.ColumnHeader>
            <Table.ColumnHeader w="23%">Description</Table.ColumnHeader>
            <Table.ColumnHeader w="10%">Secret</Table.ColumnHeader>
            <Table.ColumnHeader w="9%">Status</Table.ColumnHeader>
            <Table.ColumnHeader w="9%">Actions</Table.ColumnHeader>
          </Table.Row>
        </Table.Header>

        <Table.Body>
          {isLoading ? (
            <Table.Row>
              <Table.Cell colSpan={7}>
                <Text color="fg.muted" textAlign="center" py={8}>
                  Loading NAS clients...
                </Text>
              </Table.Cell>
            </Table.Row>
          ) : clients.length === 0 ? (
            <Table.Row>
              <Table.Cell colSpan={7}>
                <VStack py={8} gap={2}>
                  <FiServer size={28} />
                  <Text fontWeight="medium">No NAS clients found</Text>
                  <Text color="fg.muted" fontSize="sm">
                    Add a network device to get started.
                  </Text>
                </VStack>
              </Table.Cell>
            </Table.Row>
          ) : (
            clients.map((client) => (
              <Table.Row
                key={client.id}
                opacity={isPlaceholderData ? 0.5 : 1}
                _hover={{ bg: "bg.muted/50" }}
              >
                <Table.Cell fontWeight="medium" truncate>
                  {client.name}
                </Table.Cell>
                <Table.Cell fontSize="sm" fontFamily="mono" truncate>
                  {client.ip_address}
                </Table.Cell>
                <Table.Cell truncate>{client.vendor || "—"}</Table.Cell>
                <Table.Cell color="fg.muted" truncate>
                  {client.description || "—"}
                </Table.Cell>
                <Table.Cell>
                  <Badge
                    colorPalette={client.secret_is_set ? "green" : "red"}
                    variant="subtle"
                  >
                    {client.secret_is_set ? "Configured" : "Missing"}
                  </Badge>
                </Table.Cell>
                <Table.Cell>
                  <Badge
                    colorPalette={client.enabled ? "green" : "gray"}
                    variant="subtle"
                  >
                    {client.enabled ? "Enabled" : "Disabled"}
                  </Badge>
                </Table.Cell>
                <Table.Cell>
                  <HStack gap={1}>
                    <NasClientDialog client={client} />
                    <DeleteNasClient client={client} />
                  </HStack>
                </Table.Cell>
              </Table.Row>
            ))
          )}
        </Table.Body>
      </Table.Root>

      <Flex justify="space-between" align="center" mt={4} wrap="wrap" gap={3}>
        <PageSizeSelect
          value={perPage}
          onChange={(value) => {
            setPerPage(value)
            setPage(1)
          }}
        />

        <PaginationRoot
          count={count}
          pageSize={perPage}
          page={page}
          onPageChange={({ page: nextPage }) => setPage(nextPage)}
        >
          <Flex align="center" gap={4}>
            <PaginationPageText format="long" color="fg.muted" fontSize="sm" />
            <Flex>
              <PaginationPrevTrigger />
              <PaginationItems />
              <PaginationNextTrigger />
            </Flex>
          </Flex>
        </PaginationRoot>
      </Flex>
    </>
  )
}

function NasClientsPage() {
  const navigate = useNavigate({ from: Route.fullPath })
  const { search } = Route.useSearch()

  const handleSearch = (value: string) =>
    navigate({
      to: "/radius/nas_clients",
      search: (previous) => ({
        ...previous,
        page: 1,
        search: value || undefined,
      }),
    })

  return (
    <Container maxW="full">
      <PageHeader
        title="NAS Clients"
        description="Manage network devices authorized to communicate with this RADIUS server."
        icon={FiServer}
      />

      <Box mt={4}>
        <ProtocolSyncBanner protocol="radius" compact />
      </Box>

      <Flex mt={6} align="center" justify="space-between" gap={4} wrap="wrap">
        <NasClientDialog />

        <SearchBox
          initialValue={search}
          onSearch={handleSearch}
          placeholder="Search by name, IP address, vendor..."
        />
      </Flex>

      <NasClientsTable />
    </Container>
  )
}
