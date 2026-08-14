import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { UpsertWizardStateRequest, WizardProgress, WizardStateResponse } from "@paper-gen/dto";

const logger = createLogger("WizardService");

const formatWizardState = (state: {
  uid: string;
  companyUid: string;
  currentStep: number;
  completedSteps: string[];
  createdAt: Date;
  updatedAt: Date;
}): WizardStateResponse => ({
  uid: state.uid,
  companyUid: state.companyUid,
  currentStep: state.currentStep,
  completedSteps: state.completedSteps,
  createdAt: state.createdAt.toISOString(),
  updatedAt: state.updatedAt.toISOString(),
});

export class WizardService {
  getState = async (companyUid: string): Promise<WizardStateResponse | null> => {
    const state = await prisma.wizardState.findUnique({
      where: { companyUid },
    });
    return state ? formatWizardState(state) : null;
  };

  upsertState = async (companyUid: string, dto: UpsertWizardStateRequest): Promise<WizardStateResponse> => {
    try {
      const state = await prisma.wizardState.upsert({
        where: { companyUid },
        create: {
          companyUid,
          currentStep: dto.currentStep,
          completedSteps: dto.completedSteps,
        },
        update: {
          currentStep: dto.currentStep,
          completedSteps: dto.completedSteps,
        },
      });
      logger.log("Wizard state upserted", { companyUid, currentStep: dto.currentStep });
      return formatWizardState(state);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  deleteState = async (companyUid: string): Promise<void> => {
    await prisma.wizardState.deleteMany({ where: { companyUid } });
    logger.log("Wizard state deleted", { companyUid });
  };

  getProgress = async (companyUid: string): Promise<WizardProgress> => {
    const [
      media,
      section,
      edition,
      region,
      adRegion,
      fontInfo,
      colorInfo,
      pageInfo,
      pageStruct,
      adInfo,
      holiday,
      pageHeader,
      pageTemplate,
      weekPlan,
      output,
    ] = await Promise.all([
      prisma.mediaInfo.count({ where: { companyUid } }),
      prisma.sectionInfo.count({ where: { media: { companyUid } } }),
      prisma.editionInfo.count({ where: { media: { companyUid } } }),
      prisma.regionInfo.count({ where: { media: { companyUid } } }),
      prisma.adRegionInfo.count({ where: { media: { companyUid } } }),
      prisma.fontInfo.count({ where: { companyUid } }),
      prisma.colorInfo.count({ where: { companyUid } }),
      prisma.pageInfo.count({ where: { media: { companyUid } } }),
      prisma.pageStructInfo.count({ where: { media: { companyUid } } }),
      prisma.adInfo.count({ where: { media: { companyUid } } }),
      prisma.holiday.count({ where: { media: { companyUid } } }),
      prisma.pageHeader.count({ where: { media: { companyUid } } }),
      prisma.pageTemplate.count({ where: { media: { companyUid } } }),
      prisma.weekPlan.count({ where: { media: { companyUid } } }),
      prisma.outputInfo.count({ where: { companyUid } }),
    ]);

    return {
      media,
      section,
      edition,
      region,
      adRegion,
      fontInfo,
      colorInfo,
      pageInfo,
      pageStruct,
      adInfo,
      holiday,
      pageHeader,
      pageTemplate,
      weekPlan,
      output,
    };
  };
}