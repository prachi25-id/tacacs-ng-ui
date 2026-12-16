import {
  Button,
  createListCollection,
  DialogTitle,
  Select,
  Text,
  VStack,
} from "@chakra-ui/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import type { ApiError } from "@/api"
import {
  ProfilesService,
  RulesetscriptsetsService,
  RulesetscriptsService,
  RulesetsService,
  TacacsConfigsService,
  type TacacsGroupPublic,
} from "@/client"
import { ProtocolSyncApi } from "@/client/protocol-sync"
import useCustomToast from "@/hooks/useCustomToast"
import { handleError } from "@/utils"
import {
  DialogBody,
  DialogCloseTrigger,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogRoot,
  DialogTrigger,
} from "../ui/dialog"

interface Props {
  tacacs_group: TacacsGroupPublic
}

const MapTacacsGroupProfile = ({ tacacs_group }: Props) => {
  const [isOpen, setIsOpen] = useState(false)
  const [rulesetId, setRulesetId] = useState("")
  const [profileName, setProfileName] = useState("")

  const queryClient = useQueryClient()
  const { showSuccessToast } = useCustomToast()

  const { data: rulesetsData, isLoading: rulesetsLoading } = useQuery({
    queryKey: ["rulesets"],
    queryFn: () => RulesetsService.readRulesets(),
    enabled: isOpen,
  })

  const { data: profilesData, isLoading: profilesLoading } = useQuery({
    queryKey: ["profiles"],
    queryFn: () => ProfilesService.readProfiles(),
    enabled: isOpen,
  })

  useEffect(() => {
    if (!rulesetId && rulesetsData?.data?.length) {
      const defaultRuleset = rulesetsData.data.find(
        (item) => item.name === "default_ruleset",
      )
      const selected = defaultRuleset || rulesetsData.data[0]
      setRulesetId(selected.id)
    }
  }, [rulesetsData, rulesetId])

  const rulesetItems = createListCollection({
    items: (rulesetsData?.data ?? [])
      .filter((item) => item.generate_config !== false)
      .map((item) => ({
        label: item.name,
        value: item.id,
      })),
  })

  const profileItems = createListCollection({
    items: (profilesData?.data ?? [])
      .filter((item) => item.generate_config !== false)
      .map((item) => ({
        label: item.name,
        value: item.name,
      })),
  })

  const mutation = useMutation({
    mutationFn: async () => {
      if (!rulesetId || !profileName) {
        throw new Error("Select a Ruleset and an authorization Profile.")
      }

      let createdScriptId: string | undefined
      let createdSetId: string | undefined
      let activationAttempted = false

      try {
        const [scriptsResponse, setsResponse] = await Promise.all([
          RulesetscriptsService.readRulesetscripts({
            skip: 0,
            limit: 100,
          }),
          RulesetscriptsetsService.readRulesetscriptsets({
            skip: 0,
            limit: 100,
          }),
        ])

        const existingScript = scriptsResponse.data.find(
          (script) =>
            script.ruleset_id === rulesetId &&
            script.condition === "if" &&
            script.key === "group" &&
            script.value === tacacs_group.group_name,
        )

        let scriptId = existingScript?.id

        if (!scriptId) {
          const createdScript = await RulesetscriptsService.createRulesetscript(
            {
              rulesetScriptCreate: {
                condition: "if",
                key: "group",
                value: tacacs_group.group_name,
                action: "permit",
                description: `Map LDAP group ${tacacs_group.group_name} to ${profileName}`,
                ruleset_id: rulesetId,
              },
            },
          )

          scriptId = createdScript.id
          createdScriptId = createdScript.id
        }

        const existingProfileSet = setsResponse.data.find(
          (item) =>
            item.rulesetscript_id === scriptId && item.key === "profile",
        )

        if (existingProfileSet && existingProfileSet.value !== profileName) {
          throw new Error(
            `This group is already mapped to ${existingProfileSet.value}.`,
          )
        }

        if (!existingProfileSet) {
          const createdSet =
            await RulesetscriptsetsService.createRulesetscriptset({
              rulesetScriptSetCreate: {
                key: "profile",
                value: profileName,
                description: `Map ${tacacs_group.group_name} to ${profileName}`,
                rulesetscript_id: scriptId,
              },
            })

          createdSetId = createdSet.id
        }

        const preview = await TacacsConfigsService.generatePreviewTacacsConfig()

        if (!preview.data?.trim()) {
          throw new Error("Generated TACACS configuration preview is empty.")
        }

        let activeConfigId: string | undefined
        try {
          const activeConfig =
            await TacacsConfigsService.getActiveTacacsConfig()
          activeConfigId = activeConfig?.id
        } catch {
          activeConfigId = undefined
        }

        activationAttempted = true

        if (activeConfigId) {
          await TacacsConfigsService.updateTacacsConfig({
            id: activeConfigId,
            tacacsConfigUpdate: {
              data: preview.data,
              active: true,
            },
          })
        } else {
          await ProtocolSyncApi.syncTacacs()
        }

        return {
          group: tacacs_group.group_name,
          profile: profileName,
        }
      } catch (error) {
        // Clean up newly created records if activation was never attempted.
        // If activation was attempted, retain the mapping so it can be retried.
        if (!activationAttempted) {
          if (createdSetId) {
            try {
              await RulesetscriptsetsService.deleteRulesetscriptset({
                id: createdSetId,
              })
            } catch {
              // Preserve the original error.
            }
          }

          if (createdScriptId) {
            try {
              await RulesetscriptsService.deleteRulesetscript({
                id: createdScriptId,
              })
            } catch {
              // Preserve the original error.
            }
          }
        }

        throw error
      }
    },

    onSuccess: (result) => {
      showSuccessToast(
        `Group ${result.group} mapped to ${result.profile}; TACACS configuration activated.`,
      )
      setIsOpen(false)
      setProfileName("")
      queryClient.invalidateQueries({ queryKey: ["rulesetscripts"] })
      queryClient.invalidateQueries({ queryKey: ["rulesetscriptsets"] })
      queryClient.invalidateQueries({ queryKey: ["tacacs_configs"] })
      queryClient.invalidateQueries({ queryKey: ["tacacsConfigPreview"] })
      queryClient.invalidateQueries({ queryKey: ["protocol_sync_status"] })
    },

    onError: (error) => {
      queryClient.invalidateQueries({ queryKey: ["protocol_sync_status"] })
      handleError(error as ApiError)
    },
  })

  return (
    <DialogRoot
      size="lg"
      placement="center"
      open={isOpen}
      onOpenChange={({ open }) => setIsOpen(open)}
    >
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          width="full"
          justifyContent="flex-start"
        >
          Map to Profile
        </Button>
      </DialogTrigger>

      <DialogContent>
        <DialogHeader>
          <DialogTitle>Map TACACS Group to Profile</DialogTitle>
        </DialogHeader>

        <DialogBody>
          <VStack align="stretch" gap={4}>
            <Text fontSize="sm">
              LDAP group: <strong>{tacacs_group.group_name}</strong>
            </Text>

            <Text fontSize="sm" color="fg.muted">
              Select the Ruleset and the authorization Profile for this group.
              The generated TACACS configuration will be validated before
              activation.
            </Text>

            <Text fontSize="sm" fontWeight="medium">
              Ruleset
            </Text>

            <Select.Root
              collection={rulesetItems}
              size="sm"
              value={rulesetId ? [rulesetId] : []}
              onValueChange={({ value }) => setRulesetId(value[0] ?? "")}
              disabled={rulesetsLoading}
            >
              <Select.Trigger>
                <Select.ValueText placeholder="Select Ruleset" />
              </Select.Trigger>
              <Select.Positioner>
                <Select.Content>
                  {rulesetItems.items.map((item) => (
                    <Select.Item key={item.value} item={item.value}>
                      {item.label}
                      <Select.ItemIndicator />
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select.Positioner>
            </Select.Root>

            <Text fontSize="sm" fontWeight="medium">
              Authorization Profile
            </Text>

            <Select.Root
              collection={profileItems}
              size="sm"
              value={profileName ? [profileName] : []}
              onValueChange={({ value }) => setProfileName(value[0] ?? "")}
              disabled={profilesLoading}
            >
              <Select.Trigger>
                <Select.ValueText placeholder="Select Profile" />
              </Select.Trigger>
              <Select.Positioner>
                <Select.Content>
                  {profileItems.items.map((item) => (
                    <Select.Item key={item.value} item={item.value}>
                      {item.label}
                      <Select.ItemIndicator />
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select.Positioner>
            </Select.Root>
          </VStack>
        </DialogBody>

        <DialogFooter>
          <DialogCloseTrigger asChild>
            <Button variant="outline" disabled={mutation.isPending}>
              Cancel
            </Button>
          </DialogCloseTrigger>

          <Button
            onClick={() => mutation.mutate()}
            loading={mutation.isPending}
            disabled={
              !rulesetId || !profileName || rulesetsLoading || profilesLoading
            }
          >
            Save and Activate
          </Button>
        </DialogFooter>
      </DialogContent>
    </DialogRoot>
  )
}

export default MapTacacsGroupProfile
