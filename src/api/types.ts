import { z } from "zod/v4";

// Tolerant schema: only the fields we extract are described, everything else
// passes through untouched into `raw`. Dates in study records may be partial
// ("2024", "2024-05") — kept as strings here, normalized in the parser.

const dateStruct = z
  .object({
    date: z.string().optional(),
    type: z.string().optional(),
  })
  .loose();

export const studySchema = z
  .object({
    protocolSection: z
      .object({
        identificationModule: z
          .object({
            nctId: z.string().regex(/^NCT\d{8}$/),
            briefTitle: z.string().optional(),
            officialTitle: z.string().optional(),
          })
          .loose(),
        statusModule: z
          .object({
            overallStatus: z.string().optional(),
            startDateStruct: dateStruct.optional(),
            completionDateStruct: dateStruct.optional(),
            lastUpdatePostDateStruct: dateStruct.optional(),
          })
          .loose()
          .optional(),
        descriptionModule: z.object({}).loose().optional(),
        conditionsModule: z
          .object({ conditions: z.array(z.string()).optional() })
          .loose()
          .optional(),
        designModule: z
          .object({
            studyType: z.string().optional(),
            phases: z.array(z.string()).optional(),
            enrollmentInfo: z
              .object({ count: z.number().int().optional() })
              .loose()
              .optional(),
          })
          .loose()
          .optional(),
      })
      .loose(),
    resultsSection: z.object({}).loose().optional(),
    derivedSection: z.object({}).loose().optional(),
  })
  .loose();

export type Study = z.infer<typeof studySchema>;

export const studiesPageSchema = z
  .object({
    studies: z.array(z.unknown()),
    nextPageToken: z.string().optional(),
    totalCount: z.number().int().optional(),
  })
  .loose();

export type StudiesPage = z.infer<typeof studiesPageSchema>;
