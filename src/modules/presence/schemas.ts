import { z } from "zod";

export const partnerPresenceStatusSchema = z.enum(["online", "offline"]);
export type PartnerPresenceStatus = z.infer<typeof partnerPresenceStatusSchema>;

export const partnerPresenceItemSchema = z.object({
  partnerId: z.string().min(1),
  code: z.string(),
  displayName: z.string(),
  lastSeenAt: z.string().datetime().nullable(),
  status: partnerPresenceStatusSchema,
});

export type PartnerPresenceItem = z.infer<typeof partnerPresenceItemSchema>;

export const partnersPresenceResponseSchema = z.object({
  onlineCount: z.number().int().min(0),
  totalCount: z.number().int().min(0),
  partners: z.array(partnerPresenceItemSchema),
});

export type PartnersPresenceResponse = z.infer<typeof partnersPresenceResponseSchema>;
