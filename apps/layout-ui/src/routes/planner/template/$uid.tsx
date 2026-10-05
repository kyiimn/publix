import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/planner/template/$uid')({
  component: RouteComponent,
})

function RouteComponent() {
  return <div>Hello "/planner/template/$uid"!</div>
}
