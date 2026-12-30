const shape = {
  type: "object",
  properties: { payload: { type: "string" } },
  required: ["payload"],
  additionalProperties: false,
} as const
export const studio = {
  id: "opencode-provider-studio",
  methods: { manage: { input: shape, output: shape } },
  events: { shortcuts: { schema: { type: "object", properties: {}, additionalProperties: false } } },
} as const
