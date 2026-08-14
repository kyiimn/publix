import { z } from "zod";

export const upsertWizardStateSchema = z.object({
  currentStep: z.number().int().min(0),
  completedSteps: z.array(z.string()).default([]),
});

export const wizardProgressSchema = z.object({
  media: z.number().int(),
  section: z.number().int(),
  edition: z.number().int(),
  region: z.number().int(),
  adRegion: z.number().int(),
  fontInfo: z.number().int(),
  colorInfo: z.number().int(),
  pageInfo: z.number().int(),
  pageStruct: z.number().int(),
  adInfo: z.number().int(),
  holiday: z.number().int(),
  pageHeader: z.number().int(),
  pageTemplate: z.number().int(),
  weekPlan: z.number().int(),
  output: z.number().int(),
});

export type UpsertWizardStateRequest = z.infer<typeof upsertWizardStateSchema>;
export type WizardProgress = z.infer<typeof wizardProgressSchema>;

export type WizardStateResponse = {
  uid: string;
  companyUid: string;
  currentStep: number;
  completedSteps: string[];
  createdAt: string;
  updatedAt: string;
};