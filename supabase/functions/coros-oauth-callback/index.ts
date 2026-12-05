import { corosCallback } from '../_shared/coros-mcp-entry.mjs'

Deno.serve((request:Request)=>corosCallback(request,{
  enabled:Deno.env.get('COROS_MCP_ENABLED')==='true',
  site:Deno.env.get('TRAINORACLE_CANONICAL_ORIGIN') ?? ''
}))
