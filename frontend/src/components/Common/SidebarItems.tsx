import { Box, Flex, Icon, Text } from "@chakra-ui/react"
import {
  Link as RouterLink,
  useMatchRoute,
  useRouterState,
} from "@tanstack/react-router"
import { useEffect, useState } from "react"
import {
  FiChevronDown,
  FiChevronRight,
  FiCpu,
  FiDatabase,
  FiFileText,
  FiFolder,
  FiHome,
  FiKey,
  FiList,
  FiServer,
  FiSettings,
  FiShield,
  FiSliders,
  FiUser,
  FiUsers,
} from "react-icons/fi"
import type { IconType } from "react-icons/lib"
import useAuth from "@/hooks/useAuth"
import { MenuContent, MenuItem, MenuRoot, MenuTrigger } from "../ui/menu"
import { Tooltip } from "../ui/tooltip"

interface NavLeafItem {
  icon: IconType
  title: string
  path: string
  search?: Record<string, string>
  alsoMatchPaths?: string[]
  matchFocus?: string
}

interface NavGroupItem {
  id: string
  icon: IconType
  title: string
  children: NavLeafItem[]
}

type NavEntry =
  | ({ kind: "leaf" } & NavLeafItem)
  | ({ kind: "group" } & NavGroupItem)

interface NavSection {
  label: string
  entries: NavEntry[]
}

function useIsEntryActive(item: NavLeafItem): boolean {
  const matchRoute = useMatchRoute()
  const routerState = useRouterState()
  const currentSearch = (routerState.location.search ?? {}) as Record<
    string,
    unknown
  >

  const directMatch = !!matchRoute({
    to: item.path as never,
    fuzzy: item.path !== "/",
  })

  const aliasMatch = (item.alsoMatchPaths ?? []).some(
    (p) => !!matchRoute({ to: p as never, fuzzy: p !== "/" }),
  )

  if (item.matchFocus && directMatch) {
    const focus = currentSearch.focus
    if (focus) {
      return focus === item.matchFocus
    }
    return item.matchFocus === "tacacs"
  }

  return directMatch || aliasMatch
}

interface SidebarLeafProps {
  item: NavLeafItem
  indent?: boolean
  onClose?: () => void
  isCollapsed?: boolean
}

function SidebarLeaf({ item, indent, onClose, isCollapsed }: SidebarLeafProps) {
  const isActive = useIsEntryActive(item)

  return (
    <Tooltip content={item.title} placement="right" disabled={!isCollapsed}>
      <RouterLink
        to={item.path as never}
        search={item.search as never}
        onClick={onClose}
      >
        <Flex
          align="center"
          gap={2.5}
          pl={isCollapsed ? 0 : indent ? 9 : 3.5}
          pr={isCollapsed ? 0 : 3}
          py={indent ? 2 : 2.5}
          mx={2}
          my={0.5}
          borderRadius="lg"
          position="relative"
          bg={isActive ? "teal.50" : "transparent"}
          _dark={{ bg: isActive ? "rgba(0,150,136,0.14)" : "transparent" }}
          _hover={{
            bg: isActive ? "teal.50" : "gray.100",
            _dark: {
              bg: isActive ? "rgba(0,150,136,0.14)" : "whiteAlpha.50",
            },
          }}
          color={isActive ? "teal.700" : "fg.muted"}
          fontWeight={isActive ? "semibold" : "medium"}
          fontSize={indent ? "xs" : "sm"}
          transition="all 0.15s ease"
          cursor="pointer"
          justify={isCollapsed ? "center" : "flex-start"}
        >
          {isActive && (
            <Box
              position="absolute"
              left={0}
              top="22%"
              height="56%"
              width="3px"
              bg="teal.600"
              borderRadius="full"
            />
          )}
          <Icon
            as={item.icon}
            flexShrink={0}
            fontSize={!isCollapsed && indent ? "sm" : "md"}
            color={isActive ? "teal.600" : "fg.muted"}
          />
          {!isCollapsed && <Text lineClamp={1}>{item.title}</Text>}
        </Flex>
      </RouterLink>
    </Tooltip>
  )
}

function SidebarGroup({
  group,
  isExpanded,
  onToggle,
  onClose,
  isCollapsed,
}: {
  group: NavGroupItem
  isExpanded: boolean
  onToggle: () => void
  onClose?: () => void
  isCollapsed?: boolean
}) {
  const matchRoute = useMatchRoute()
  const hasActiveChild = group.children.some((child) => {
    const direct = !!matchRoute({
      to: child.path as never,
      fuzzy: child.path !== "/",
    })
    const alias = (child.alsoMatchPaths ?? []).some(
      (p) => !!matchRoute({ to: p as never, fuzzy: p !== "/" }),
    )
    return direct || alias
  })

  if (isCollapsed) {
    return (
      <MenuRoot positioning={{ placement: "right-start" }}>
        <Tooltip content={group.title} placement="right">
          <MenuTrigger asChild>
            <Flex
              align="center"
              justify="center"
              py={2.5}
              mx={2}
              my={0.5}
              borderRadius="lg"
              position="relative"
              bg={hasActiveChild ? "teal.50" : "transparent"}
              _dark={{
                bg: hasActiveChild ? "rgba(0,150,136,0.14)" : "transparent",
              }}
              _hover={{
                bg: hasActiveChild ? "teal.50" : "gray.100",
                _dark: {
                  bg: hasActiveChild ? "rgba(0,150,136,0.14)" : "whiteAlpha.50",
                },
              }}
              color={hasActiveChild ? "teal.700" : "fg.muted"}
              cursor="pointer"
            >
              {hasActiveChild && (
                <Box
                  position="absolute"
                  left={0}
                  top="22%"
                  height="56%"
                  width="3px"
                  bg="teal.600"
                  borderRadius="full"
                />
              )}
              <Icon
                as={group.icon}
                fontSize="md"
                color={hasActiveChild ? "teal.600" : "fg.muted"}
              />
            </Flex>
          </MenuTrigger>
        </Tooltip>
        <MenuContent minW="210px" zIndex={1500}>
          <Text
            px={3}
            py={1.5}
            fontSize="2xs"
            fontWeight="bold"
            textTransform="uppercase"
            color="fg.subtle"
            letterSpacing="wider"
          >
            {group.title}
          </Text>
          {group.children.map((child) => (
            <RouterLink
              key={`${child.path}-${child.title}`}
              to={child.path as never}
              search={child.search as never}
              onClick={onClose}
              style={{ textDecoration: "none" }}
            >
              <MenuItem
                value={`${group.id}-${child.title}`}
                gap={2.5}
                cursor="pointer"
                py={2}
              >
                <Icon as={child.icon} color="fg.muted" />
                <Text fontSize="sm">{child.title}</Text>
              </MenuItem>
            </RouterLink>
          ))}
        </MenuContent>
      </MenuRoot>
    )
  }

  return (
    <Box>
      <Flex
        align="center"
        justify="space-between"
        px={3.5}
        py={2.5}
        mx={2}
        my={0.5}
        borderRadius="lg"
        position="relative"
        bg={hasActiveChild && !isExpanded ? "teal.50" : "transparent"}
        _dark={{
          bg:
            hasActiveChild && !isExpanded
              ? "rgba(0,150,136,0.14)"
              : "transparent",
        }}
        _hover={{
          bg: "gray.100",
          _dark: { bg: "whiteAlpha.50" },
        }}
        color={hasActiveChild ? "teal.700" : "fg.muted"}
        fontWeight={hasActiveChild ? "semibold" : "medium"}
        fontSize="sm"
        transition="all 0.15s ease"
        cursor="pointer"
        onClick={onToggle}
        role="button"
        aria-expanded={isExpanded}
      >
        <Flex align="center" gap={2.5} minW={0}>
          <Icon
            as={group.icon}
            flexShrink={0}
            fontSize="md"
            color={hasActiveChild ? "teal.600" : "fg.muted"}
          />
          <Text lineClamp={1}>{group.title}</Text>
        </Flex>
        <Icon
          as={isExpanded ? FiChevronDown : FiChevronRight}
          fontSize="xs"
          color="fg.subtle"
          flexShrink={0}
        />
      </Flex>

      {isExpanded && (
        <Box
          ml={5}
          pl={1}
          borderLeftWidth="1px"
          borderColor="border.subtle"
          my={0.5}
        >
          {group.children.map((child) => (
            <SidebarLeaf
              key={`${child.path}-${child.title}`}
              item={child}
              indent
              onClose={onClose}
              isCollapsed={isCollapsed}
            />
          ))}
        </Box>
      )}
    </Box>
  )
}

function SectionLabel({
  label,
  isCollapsed,
}: {
  label: string
  isCollapsed?: boolean
}) {
  if (isCollapsed) {
    return (
      <Flex justify="center" align="center" my={2}>
        <Box
          w="6px"
          h="6px"
          borderRadius="full"
          bg="border.subtle"
          opacity={0.6}
        />
      </Flex>
    )
  }

  return (
    <Text
      fontSize="2xs"
      fontWeight="extrabold"
      color="fg.subtle"
      textTransform="uppercase"
      letterSpacing="widest"
      px={4}
      pt={4}
      pb={1.5}
      opacity={0.75}
    >
      {label}
    </Text>
  )
}

interface SidebarItemsProps {
  onClose?: () => void
  isCollapsed?: boolean
}

const SidebarItems = ({ onClose, isCollapsed }: SidebarItemsProps) => {
  const { user: currentUser } = useAuth()
  const matchRoute = useMatchRoute()

  const isLocalUsersActive =
    !!matchRoute({ to: "/tacacs_users", fuzzy: true }) ||
    !!matchRoute({ to: "/radius/users_groups", fuzzy: true }) ||
    !!matchRoute({ to: "/radius/memberships", fuzzy: true })

  const isLdapActive =
    !!matchRoute({ to: "/mavises", fuzzy: true }) ||
    !!matchRoute({ to: "/radius/ldap", fuzzy: true })

  const isServerSettingsActive =
    !!matchRoute({ to: "/tacacs_configs", fuzzy: true }) ||
    !!matchRoute({ to: "/radius/server_config", fuzzy: true }) ||
    !!matchRoute({ to: "/radius/service", fuzzy: true })

  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(
    () => ({
      "local-users": isLocalUsersActive,
      "ldap-integration": isLdapActive,
      "server-settings": isServerSettingsActive,
    }),
  )

  useEffect(() => {
    setExpandedGroups((prev) => ({
      ...prev,
      ...(isLocalUsersActive ? { "local-users": true } : {}),
      ...(isLdapActive ? { "ldap-integration": true } : {}),
      ...(isServerSettingsActive ? { "server-settings": true } : {}),
    }))
  }, [isLocalUsersActive, isLdapActive, isServerSettingsActive])

  const toggleGroup = (id: string) => {
    setExpandedGroups((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const sections: NavSection[] = [
    {
      label: "Overview",
      entries: [
        {
          kind: "leaf",
          icon: FiHome,
          title: "Dashboard",
          path: "/",
        },
      ],
    },
    {
      label: "Config",
      entries: [
        {
          kind: "leaf",
          icon: FiServer,
          title: "Hosts",
          path: "/hosts",
        },
        {
          kind: "leaf",
          icon: FiCpu,
          title: "NAS Clients",
          path: "/radius/nas_clients",
        },
        {
          kind: "leaf",
          icon: FiFolder,
          title: "Groups",
          path: "/groups",
          alsoMatchPaths: ["/tacacs_groups"],
        },
        {
          kind: "group",
          id: "local-users",
          icon: FiUsers,
          title: "Local Users",
          children: [
            {
              icon: FiUser,
              title: "TACACS Local Users",
              path: "/tacacs_users",
            },
            {
              icon: FiUsers,
              title: "RADIUS Local Users",
              path: "/radius/users_groups",
              alsoMatchPaths: ["/radius/memberships"],
            },
          ],
        },
        {
          kind: "leaf",
          icon: FiFileText,
          title: "Profiles",
          path: "/profiles",
        },
        {
          kind: "leaf",
          icon: FiShield,
          title: "Rulesets",
          path: "/rulesets",
        },
        {
          kind: "leaf",
          icon: FiKey,
          title: "Reply Attributes",
          path: "/radius/reply_attributes",
        },
      ],
    },
    {
      label: "Monitoring",
      entries: [
        {
          kind: "leaf",
          icon: FiList,
          title: "TACACS Logs",
          path: "/tacacs_logs",
        },
        {
          kind: "leaf",
          icon: FiFileText,
          title: "RADIUS Logs",
          path: "/radius/logs",
          alsoMatchPaths: ["/radius/auth_events", "/radius/accounting"],
        },
      ],
    },
    {
      label: "Admin",
      entries: [
        {
          kind: "leaf",
          icon: FiSliders,
          title: "NG Settings",
          path: "/tacacs_ng_settings",
        },
        ...(currentUser?.is_superuser
          ? [
              {
                kind: "leaf" as const,
                icon: FiUsers,
                title: "User Management",
                path: "/admin/users_management",
              },
            ]
          : []),
        {
          kind: "group",
          id: "ldap-integration",
          icon: FiDatabase,
          title: "LDAP Integration",
          children: [
            {
              icon: FiDatabase,
              title: "TACACS LDAP Settings",
              path: "/mavises",
            },
            {
              icon: FiDatabase,
              title: "RADIUS LDAP Settings",
              path: "/radius/ldap",
            },
          ],
        },
        {
          kind: "group",
          id: "server-settings",
          icon: FiSettings,
          title: "Server Settings",
          children: [
            {
              icon: FiSettings,
              title: "TACACS Configuration",
              path: "/tacacs_configs",
            },
            {
              icon: FiServer,
              title: "RADIUS Configuration",
              path: "/radius/server_config",
              alsoMatchPaths: ["/radius/service"],
            },
          ],
        },
      ],
    },
  ]

  return (
    <Box py={2}>
      {sections.map((section) => (
        <Box key={section.label}>
          <SectionLabel label={section.label} isCollapsed={isCollapsed} />
          {section.entries.map((entry) =>
            entry.kind === "leaf" ? (
              <SidebarLeaf
                key={entry.path}
                item={entry}
                onClose={onClose}
                isCollapsed={isCollapsed}
              />
            ) : (
              <SidebarGroup
                key={entry.id}
                group={entry}
                isExpanded={!!expandedGroups[entry.id]}
                onToggle={() => toggleGroup(entry.id)}
                onClose={onClose}
                isCollapsed={isCollapsed}
              />
            ),
          )}
        </Box>
      ))}
    </Box>
  )
}

export default SidebarItems
