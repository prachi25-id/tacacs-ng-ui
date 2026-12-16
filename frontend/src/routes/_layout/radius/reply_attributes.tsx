import { createFileRoute } from "@tanstack/react-router"
import { RadiusAttributesPage } from "./-attribute_page"

export const Route = createFileRoute("/_layout/radius/reply_attributes")({
  component: () => <RadiusAttributesPage kind="reply" />,
})
