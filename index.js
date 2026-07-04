// ============================================
// Telegram Personal Assistant - Cloudflare Worker
// ============================================

import { sendCriticalAlert } from './diagnostics.js';
import { handleReminders } from './reminders.js';
import { handleTelegramUpdate } from './telegram.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/webhook') {
      try {
        const body = await request.json();
        ctx.waitUntil(alertOnFailure(env, handleTelegramUpdate(body, env), {
          stage: 'worker_exception',
          error_type: 'UnhandledPromiseRejection',
          raw_message: safeRawUpdate(body)
        }));
        return new Response('OK', { status: 200 });
      } catch (err) {
        console.error('Webhook error:', err);
        ctx.waitUntil(sendCriticalAlert(env, {
          stage: 'worker_exception',
          error_type: err.name || 'WorkerException',
          error_message: err.message,
          raw_message: '',
          timestamp: new Date().toISOString()
        }));
        return new Response('Error', { status: 500 });
      }
    }

    if (url.pathname === '/health') {
      return new Response('OK', { status: 200 });
    }

    return new Response('Not Found', { status: 404 });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(alertOnFailure(env, handleReminders(env), {
      stage: 'scheduled_reminders',
      error_type: 'UnhandledPromiseRejection',
      raw_message: 'scheduled reminders'
    }));
  }
};

async function alertOnFailure(env, promise, context = {}) {
  try {
    return await promise;
  } catch (err) {
    await sendCriticalAlert(env, {
      stage: context.stage || 'worker_exception',
      error_type: context.error_type || err.name || 'UnhandledPromiseRejection',
      error_message: err.message || String(err),
      raw_message: context.raw_message || '',
      timestamp: new Date().toISOString()
    });
    throw err;
  }
}

function safeRawUpdate(body) {
  try {
    const message = body?.message || body?.edited_message || {};
    return message.text || message.caption || JSON.stringify({ update_id: body?.update_id || '' });
  } catch {
    return '';
  }
}
