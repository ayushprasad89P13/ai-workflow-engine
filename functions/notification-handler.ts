// =============================================================================
// EVENT TRIGGER HANDLER: notification_dispatch
//
// Invoked by the Hasura Event Trigger when a new row is INSERT-ed into the
// `notifications` table (by the 'notify' step executor).
//
// This handler:
// 1. Validates the incoming event trigger webhook secret
// 2. Extracts the notification payload (channel, target, message)
// 3. Dispatches the notification (mock: logs to console with structured format)
// 4. Updates the notification status to 'sent' (or 'failed' on error)
//
// In production, step 3 would integrate with real services:
//   - Slack: via Slack Web API (chat.postMessage)
//   - Email: via SendGrid, AWS SES, or similar
//   - SMS: via Twilio
//
// Endpoint: POST /v1/notification-handler
// Called by: Hasura Event Trigger (notification_dispatch)
// =============================================================================

import type { Request, Response } from 'express';
import type { HasuraEventPayload, Notification } from './_utils/types';
import { updateNotificationStatus } from './_utils/graphql-client';

export default async function handler(
  req: Request,
  res: Response
): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ message: 'Method not allowed. Use POST.' });
    return;
  }

  try {
    // ------------------------------------------------------------------
    // 1. VALIDATE EVENT TRIGGER WEBHOOK SECRET
    // ------------------------------------------------------------------
    const webhookSecret =
      req.headers['x-nhost-webhook-secret'] as string | undefined;
    const expectedSecret =
      process.env.NHOST_WEBHOOK_SECRET || 'nhost-webhook-secret';

    if (webhookSecret && webhookSecret !== expectedSecret) {
      console.warn(
        `[notification-handler] Invalid webhook secret received`
      );
      res.status(401).json({ message: 'Invalid webhook secret.' });
      return;
    }

    // ------------------------------------------------------------------
    // 2. PARSE EVENT PAYLOAD
    // ------------------------------------------------------------------
    const eventPayload = req.body as HasuraEventPayload<Notification>;

    // Validate event structure
    if (!eventPayload.event?.data?.new) {
      console.error(
        `[notification-handler] Malformed event payload — missing event.data.new`
      );
      res.status(400).json({ message: 'Malformed event payload.' });
      return;
    }

    const notification = eventPayload.event.data.new;
    const { id, workflow_run_id, payload, status } = notification;

    // Skip if already processed
    if (status !== 'pending') {
      console.log(
        `[notification-handler] Skipping notification ${id} — ` +
        `already in '${status}' state`
      );
      res.status(200).json({ message: 'Already processed.' });
      return;
    }

    console.log(
      `[notification-handler] Processing notification ${id} | ` +
      `Run: ${workflow_run_id} | ` +
      `Channel: ${payload?.channel || 'unknown'} | ` +
      `Retry: ${eventPayload.delivery_info?.current_retry || 0}/${eventPayload.delivery_info?.max_retries || 0}`
    );

    // ------------------------------------------------------------------
    // 3. DISPATCH NOTIFICATION (Mock Implementation)
    //    In production, replace with actual API calls.
    // ------------------------------------------------------------------
    await updateNotificationStatus(id, 'processing');

    const channel = payload?.channel || 'log';
    const target = payload?.target || 'default';
    const message = payload?.message || 'No message provided';
    const timestamp = payload?.timestamp || new Date().toISOString();

    switch (channel) {
      case 'slack':
        // MOCK: Slack webhook integration
        console.log(
          `\n` +
          `╔══════════════════════════════════════════════════════════════╗\n` +
          `║  📢 SLACK NOTIFICATION (MOCK)                              ║\n` +
          `╠══════════════════════════════════════════════════════════════╣\n` +
          `║  Channel:  ${String(target).padEnd(48)}║\n` +
          `║  Time:     ${String(timestamp).padEnd(48)}║\n` +
          `║  Run ID:   ${String(workflow_run_id).substring(0, 36).padEnd(48)}║\n` +
          `╠══════════════════════════════════════════════════════════════╣\n` +
          `║  Message:                                                  ║\n` +
          `║  ${String(message).substring(0, 58).padEnd(58)}║\n` +
          `╚══════════════════════════════════════════════════════════════╝\n`
        );
        break;

      case 'email':
        // MOCK: Email dispatch (SendGrid / SES)
        console.log(
          `\n` +
          `╔══════════════════════════════════════════════════════════════╗\n` +
          `║  📧 EMAIL NOTIFICATION (MOCK)                              ║\n` +
          `╠══════════════════════════════════════════════════════════════╣\n` +
          `║  To:       ${String(target).padEnd(48)}║\n` +
          `║  Time:     ${String(timestamp).padEnd(48)}║\n` +
          `║  Run ID:   ${String(workflow_run_id).substring(0, 36).padEnd(48)}║\n` +
          `╠══════════════════════════════════════════════════════════════╣\n` +
          `║  Body:                                                     ║\n` +
          `║  ${String(message).substring(0, 58).padEnd(58)}║\n` +
          `╚══════════════════════════════════════════════════════════════╝\n`
        );
        break;

      case 'sms':
        // MOCK: SMS dispatch (Twilio)
        console.log(
          `\n📱 SMS (MOCK) → ${String(target)}: ${String(message).substring(0, 100)}\n`
        );
        break;

      default:
        // Generic log output
        console.log(
          `\n📋 NOTIFICATION [${channel}] → ${target}: ${message}\n`
        );
    }

    // ------------------------------------------------------------------
    // 4. UPDATE NOTIFICATION STATUS TO 'sent'
    // ------------------------------------------------------------------
    await updateNotificationStatus(id, 'sent');

    console.log(
      `[notification-handler] Notification ${id} dispatched successfully ` +
      `via ${channel} to ${target}`
    );

    res.status(200).json({
      message: 'Notification dispatched successfully.',
      notification_id: id,
      channel,
      target,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Notification dispatch failed';

    console.error(`[notification-handler] Error:`, message);

    // Try to mark the notification as failed
    try {
      const notification = req.body?.event?.data?.new;
      if (notification?.id) {
        await updateNotificationStatus(notification.id, 'failed');
      }
    } catch (updateErr) {
      console.error(
        `[notification-handler] Failed to update notification status:`,
        updateErr
      );
    }

    // Return 200 to prevent Hasura from retrying (we handle retries ourselves)
    // Returning a non-200 would cause Hasura to retry based on retry_conf
    res.status(200).json({
      message: `Notification dispatch failed: ${message}`,
      error: true,
    });
  }
}
