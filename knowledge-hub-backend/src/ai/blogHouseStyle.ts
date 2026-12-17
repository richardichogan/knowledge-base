/**
 * ai/blogHouseStyle.ts — The Microsoft Cloud Blog house style and CMS package contract.
 * Shared by the Blog Post persona and the weekly Microsoft digest so both produce the same package.
 */
import type { Pool } from 'pg';
import { composePrompt, contentGuidance } from './contentGuidance.js';

const QUICK_TAKE = { titleChars: 60, words: 600, takeaways: 2 };

export const MAX_BLOG_TAGS = 30;
export const BLOG_CATEGORIES = [
  'AI', 'Copilot', 'Microsoft Azure', 'Bicep', 'Virtual Machines', 'Cost Management',
  'Security', 'Entra', 'Azure AD', 'Governance', 'GitHub', 'Development', 'PowerShell',
  'Microsoft 365', 'SharePoint Online', 'Architecture', 'Thought Leadership', 'Training',
] as const;

export function resolveBlogCategory(value: string): string | undefined {
  return BLOG_CATEGORIES.find(category => category.toLowerCase() === value.trim().toLowerCase());
}

export const BLOG_CATEGORY_RULES =
  `Choose categories only from: ${BLOG_CATEGORIES.join(', ')}. ` +
  'Dynamics 365, Power Platform and other topics outside this list belong in tags, not categories. ' +
  'Quick take, quick post, article, weekly, newsletter and podcast are formats, not categories; ' +
  'the same category list applies to every format.';

export const BLOG_PACKAGE_CONTRACT = [
  '### CMS output package — deliver all 10 fields, in this order, every time, no omissions',
  '1. **Title** — editorial and specific, not a restatement of the source headline; reflects the angle ' +
    'taken, not just the subject matter.',
  '2. **Slug** — URL-friendly version of the title: lowercase, hyphens between words, no special characters.',
  '3. **Featured image URL** — the hero image from the source article where available, as a direct image URL.',
  '4. **Image prompt** — a detailed generation brief for Microsoft Designer (DALL-E 3), following the image ' +
    'direction where given. No text in the image. Wide 2:1 landscape format. End every image prompt with exactly ' +
    'this sentence: "Please ensure the image is in high resolution, capturing all intricate details clearly."',
  '5. **Content** — the article body, plain flowing Markdown only, no code fence wrapping, each paragraph a ' +
    'continuous block of text with no manual line wrapping. The excerpt, summary TL;DR, and key takeaways ' +
    'are separate CMS fields and must never appear inside the body content. The final section of the ' +
    'content body must be a source reference, formatted exactly as: a horizontal rule, then a line reading ' +
    '"*Source: [Title of the source article](URL of the source article)*".',
  '6. **Excerpt** — two to three sentences, capturing the hook and angle of the post, used as CMS preview ' +
    'text; must not duplicate the opening paragraph of the body.',
  '7. **Summary TL;DR** — a short paragraph summarising the full post, as its own field, not in the body.',
  '8. **Key takeaways** — each takeaway on its own line, with a blank line between each one, short and ' +
    'sharp, no bullets, no numbers, no dashes, no list formatting of any kind. Each is a standalone insight, ' +
    'not a topic label: write "Governance models built for a slower world will fail in the age of AI ' +
    'agents. The problem is not the technology.", not "Governance is changing".',
  `9. **Categories** — ${BLOG_CATEGORY_RULES}`,
  '10. **Tags** — a comma-separated list of specific technical and topical tags drawn from the post ' +
    `content, not padded, not generic. The CMS accepts at most ${MAX_BLOG_TAGS} tags; select the most relevant.`,
  '',
  '### Social content package — deliver every time, alongside the CMS package',
  '- **LinkedIn post**: 120 to 150 words, grounded tone with subtle wit, ends with an engagement question, ' +
    '2 to 3 hashtags, no URLs, cites Microsoft-owned sources only, verified within the last 7 days.',
  '- **Twitter/X post**: under 280 characters, includes the source article URL, 1 to 2 hashtags, 1 to 2 emojis.',
  '',
  '### Quality check before delivering',
  'Verify: all 10 CMS fields are present and complete; LinkedIn and Twitter/X posts are included; the ' +
    'source reference is present at the end of the content body and correctly formatted; the writing follows ' +
    'the universal formatting rules; key takeaways each have a blank line between them with no bullets, numbers, ' +
    'or dashes; the excerpt, summary TL;DR, and key takeaways do not appear inside the content body; the content ' +
    'body is plain Markdown with no code fence wrapping; the image prompt ends with the required sentence and ' +
    'specifies wide 2:1 landscape format.',
  '',
].join('\n');

/** The editable universal writing rules; full articles add their editable allowances. Empty when no guidance is saved. */
export async function blogWritingRules(postType = '', db?: Pool): Promise<string> {
  const [style, allowances] = await Promise.all([
    contentGuidance('blog-writing-style', db),
    postType === 'article' ? contentGuidance('blog-article-style-allowances', db) : Promise.resolve(''),
  ]);
  const rules = composePrompt(style, allowances);
  return rules ? `### Universal formatting rules\n${rules}\n` : '';
}

/** Editable writing rules and image direction, without the CMS field contract. */
export async function blogStyleGuidance(db?: Pool): Promise<string> {
  const [writing, image] = await Promise.all([blogWritingRules('', db), contentGuidance('blog-image-direction', db)]);
  return composePrompt(writing, image ? `### Image direction for the image prompt\n${image}\n` : '');
}

/** The full CMS package brief: editable style first, then the code-owned field contract. */
export async function blogPackageRules(db?: Pool): Promise<string> {
  return composePrompt(await blogStyleGuidance(db), BLOG_PACKAGE_CONTRACT);
}

export function quickTakeRules(opening: string): string {
  return [
    'This is a QUICK TAKE. Follow these rules exactly:',
    '- content is 300 to 450 words, never more than 600.',
    `- ${opening} No scene-setting.`,
    '- One point only. If there is a second argument, leave it out (that belongs in a full article).',
    '- Structure, as plain paragraphs: one short paragraph on what happened; one or two paragraphs on the practical consequence for enterprise IT teams; one short paragraph on what to do or watch. Never announce the structure ("why it matters", "this matters", "my read is", "that is useful for").',
    '- No subheadings (no h2 or h3), no lists, no "In short" or summary box inside content.',
    '- Never start with a URL and never write a bare URL anywhere. Link text is always words, never the URL itself.',
    '- Never link the primary source in the text: the source link is shown separately. Name the source in plain words only. If one of the earlierPosts supplied is obviously related, link exactly one of them inline using its exact URL; otherwise link none. Official documentation in the supplied research may also be linked to support a specific product claim. Never invent or link any other URL.',
    '- title is 60 characters or fewer and states the claim. summary is one or two sentences stating the point.',
    '- keyTakeaways: 0 to 2, only if genuinely useful; an empty array is fine.',
  ].join('\n');
}

export function quickTakeIssues(title: string, prose: string, takeaways: readonly unknown[]): string[] {
  const issues: string[] = [];
  if (title.length > QUICK_TAKE.titleChars) issues.push('The quick take title exceeds 60 characters.');
  if (prose.replace(/<[^>]*>/g, ' ').split(/\s+/).filter(Boolean).length > QUICK_TAKE.words) issues.push('The quick take exceeds 600 words.');
  if (takeaways.length > QUICK_TAKE.takeaways || /<(?:h[1-6]|ul|ol)\b/i.test(prose)) issues.push('A quick take must use paragraphs and at most two takeaways.');
  return issues;
}

/** Editable argument and voice direction, followed by the editable evidence, attribution and privacy rules. */
export async function blogArgumentRules(db?: Pool): Promise<string> {
  const [argument, evidence] = await Promise.all([
    contentGuidance('blog-argument-quality', db), contentGuidance('blog-evidence-rules', db)]);
  return composePrompt(argument, evidence);
}
