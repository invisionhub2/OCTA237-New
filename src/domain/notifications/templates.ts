import { ValidationError } from '../errors/app-error.ts';
import type { NotificationTemplateKey } from './entities.ts';

export interface RenderedTemplate {
  readonly subject: string;
  readonly bodyText: string;
  readonly bodyHtml: string;
}

/**
 * Escapes HTML special characters to neutralize injection inside email templates.
 */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function wrapHtmlEmail(title: string, bodyParagraphs: readonly string[]): string {
  const safeTitle = escapeHtml(title);
  const safeParagraphs = bodyParagraphs
    .map(
      (p) =>
        `<p style="margin:0 0 12px 0;color:#334155;font-size:14px;line-height:1.6;">${escapeHtml(p)}</p>`,
    )
    .join('');

  return [
    '<!doctype html>',
    '<html><body style="font-family:sans-serif;background:#f8fafc;padding:24px;">',
    '<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;padding:24px;">',
    `<h1 style="margin:0 0 16px 0;font-size:18px;color:#0f172a;">${safeTitle}</h1>`,
    safeParagraphs,
    '<hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;" />',
    '<p style="margin:0;font-size:12px;color:#64748b;">JAMB Examination Intelligence Platform</p>',
    '</div></body></html>',
  ].join('');
}

export type NotificationTemplateParams =
  | {
      readonly key: 'exam_graded_summary';
      readonly studentName: string;
      readonly scorePercent: number;
      readonly correctCount: number;
      readonly totalQuestions: number;
      readonly sessionId: string;
    }
  | {
      readonly key: 'subscription_activated_receipt';
      readonly fullName: string;
      readonly planCode: string;
      readonly provider: string;
      readonly reference: string;
    }
  | {
      readonly key: 'syllabus_published_notice';
      readonly subjectCode: string;
      readonly versionLabel: string;
      readonly topicCount: number;
    }
  | {
      readonly key: 'welcome_registered';
      readonly fullName: string;
    };

export function renderNotificationTemplate(params: NotificationTemplateParams): RenderedTemplate {
  switch (params.key) {
    case 'exam_graded_summary': {
      const subject = `CBT Simulation Graded: ${Math.round(params.scorePercent)}% (${params.correctCount}/${params.totalQuestions})`;
      const lines = [
        `Hello ${params.studentName}, your UTME mock session has been graded on the server.`,
        `Score: ${Math.round(params.scorePercent)}% (${params.correctCount} correct out of ${params.totalQuestions} questions).`,
        `Your topic mastery and study priorities have been updated automatically (Session ${params.sessionId.slice(0, 8)}).`,
      ];
      return {
        subject,
        bodyText: lines.join('\n\n'),
        bodyHtml: wrapHtmlEmail(subject, lines),
      };
    }
    case 'subscription_activated_receipt': {
      const subject = `Subscription Active: ${params.planCode.toUpperCase()} (${params.provider})`;
      const lines = [
        `Hello ${params.fullName}, your ${params.planCode} plan is now active following verified ${params.provider} payment confirmation.`,
        `Transaction reference: ${params.reference}.`,
        'Updated offline pack quotas and prediction entitlements are immediately available on your account.',
      ];
      return {
        subject,
        bodyText: lines.join('\n\n'),
        bodyHtml: wrapHtmlEmail(subject, lines),
      };
    }
    case 'syllabus_published_notice': {
      const subject = `Published Syllabus Update: ${params.subjectCode} ${params.versionLabel}`;
      const lines = [
        `Syllabus version ${params.versionLabel} for ${params.subjectCode} (${params.topicCount} topics) has been published and locked.`,
        'Analytical pipelines and future practice pools now align with this version.',
      ];
      return {
        subject,
        bodyText: lines.join('\n\n'),
        bodyHtml: wrapHtmlEmail(subject, lines),
      };
    }
    case 'welcome_registered': {
      const subject = 'Welcome to JAMB Examination Intelligence';
      const lines = [
        `Welcome ${params.fullName}. Your candidate account is active.`,
        'You can explore published syllabuses, launch timed CBT mocks, and sync offline practice packs.',
      ];
      return {
        subject,
        bodyText: lines.join('\n\n'),
        bodyHtml: wrapHtmlEmail(subject, lines),
      };
    }
    default: {
      const exhaustive: never = params;
      throw new ValidationError(
        `Unsupported notification template: ${String((exhaustive as { key: NotificationTemplateKey }).key)}`,
      );
    }
  }
}
