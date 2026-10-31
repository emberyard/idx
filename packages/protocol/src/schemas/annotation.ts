import { z } from 'zod';
import { ANNOTATE } from '../config.js';
import { Id } from './entities.js';

const L = ANNOTATE.limits;
const Num = z.number().finite();
/** IDX-516: what a pick read from the page (`AnnotationTarget` in config.ts). Strict and capped: the page is untrusted. */
export const AnnotationTargetSchema = z.object({
  kind: z.enum(['element', 'area']),
  selector: z.string().max(L.selectorChars * 2),
  tag: z.string().max(40),
  html: z.string().max(L.htmlChars * 2),
  text: z.string().max(L.textChars * 2),
  selection: z.string().max(L.selectionChars * 2),
  styles: z.record(z.string().max(60), z.string().max(L.styleValueChars * 2)),
  rect: z.object({ x: Num, y: Num, w: Num, h: Num }).strict(),
  viewport: z.object({ w: Num, h: Num }).strict(),
}).strict();

/** One comment kept on a page. `pageKey` is `annotationPageKey(url)`. */
export const Annotation = z.object({
  id: Id,
  projectId: z.string(),
  pageKey: z.string(),
  url: z.string(),
  title: z.string(),
  kind: z.enum(ANNOTATE.kinds),
  note: z.string(),
  target: AnnotationTargetSchema,
  status: z.enum(['open', 'resolved']),
  createdAt: z.number().int(),
  resolvedAt: z.number().int().nullable(),
}).strict();
export type Annotation = z.infer<typeof Annotation>;

export const AnnotateListParams = z.object({ projectId: z.string(), pageKey: z.string().optional() }).strict();
export const AnnotateAddParams = z.object({
  projectId: z.string(),
  url: z.string().max(4_000),
  title: z.string().max(L.textChars * 2),
  kind: z.enum(ANNOTATE.kinds),
  note: z.string().max(L.noteChars),
  target: AnnotationTargetSchema,
}).strict();
export const AnnotateResolveParams = z.object({ id: Id, resolved: z.boolean() }).strict();
export const AnnotateRemoveParams = z.object({ id: Id }).strict();
