import { supabase } from '../../lib/supabase.js';
import { syncTransactions } from '../../lib/sync-transactions.js';
import { updateItemStatus } from '../../lib/item-status.js';
import { withRetry } from '../../lib/retry.js';

/**
 * Vercel Edge Function: Receives Plaid webhooks
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const webhook = req.body;
    console.log('Received Plaid webhook:', JSON.stringify(webhook, null, 2));

    const { webhook_type, webhook_code, item_id } = webhook;

    // Store webhook event
    const { error: logError } = await supabase
      .from('plaid_webhook_events')
      .insert({
        webhook_type,
        webhook_code,
        plaid_item_id: item_id,
        payload: webhook
      });

    if (logError) {
      console.error('Error logging webhook:', logError);
    }

    // Handle different webhook types
    if (webhook_type === 'TRANSACTIONS') {
      await handleTransactionWebhook(webhook);
    } else if (webhook_type === 'ITEM') {
      await handleItemWebhook(webhook);
    } else {
      console.log(`Unhandled webhook type: ${webhook_type}`);
    }

    // Mark webhook as processed
    await supabase
      .from('plaid_webhook_events')
      .update({ 
        processed: true, 
        processed_at: new Date().toISOString() 
      })
      .eq('plaid_item_id', item_id)
      .eq('webhook_code', webhook_code)
      .order('created_at', { ascending: false })
      .limit(1);

    return res.status(200).json({ success: true });

  } catch (error) {
    console.error('Webhook processing error:', error);

    // Log error in webhook events
    try {
      await supabase
        .from('plaid_webhook_events')
        .update({ 
          error_message: error.message 
        })
        .eq('plaid_item_id', req.body.item_id)
        .eq('webhook_code', req.body.webhook_code)
        .order('created_at', { ascending: false })
        .limit(1);
    } catch (logError) {
      console.error('Error logging webhook failure:', logError);
    }

    return res.status(500).json({
      error: 'Webhook processing failed',
      message: error.message
    });
  }
}

/**
 * Handle TRANSACTIONS webhooks
 */
async function handleTransactionWebhook(webhook) {
  const { webhook_code, item_id } = webhook;

  console.log(`Handling TRANSACTIONS webhook: ${webhook_code}`);

  switch (webhook_code) {
    case 'SYNC_UPDATES_AVAILABLE':
    case 'HISTORICAL_UPDATE':
    case 'DEFAULT_UPDATE':
      await triggerTransactionSync(item_id);
      break;

    case 'TRANSACTIONS_REMOVED':
      // Already handled in sync process
      console.log('TRANSACTIONS_REMOVED - no action needed');
      break;

    default:
      console.log(`Unhandled transaction webhook code: ${webhook_code}`);
  }
}

/**
 * Handle ITEM webhooks
 */
async function handleItemWebhook(webhook) {
  const { webhook_code, item_id, error: plaidError } = webhook;

  console.log(`Handling ITEM webhook: ${webhook_code}`);

  switch (webhook_code) {
    case 'ERROR':
      await updateItemStatus(
        item_id, 
        'error', 
        plaidError?.error_message || 'Item error'
      );
      break;

    case 'PENDING_EXPIRATION':
      await updateItemStatus(
        item_id,
        'active',
        'Item needs re-authentication soon'
      );
      break;

    case 'USER_PERMISSION_REVOKED':
      await updateItemStatus(
        item_id,
        'inactive',
        'User revoked permissions at institution'
      );
      break;

    case 'WEBHOOK_UPDATE_ACKNOWLEDGED':
      console.log('Webhook URL update acknowledged');
      break;

    default:
      console.log(`Unhandled item webhook code: ${webhook_code}`);
  }
}

/**
 * Trigger transaction sync for an item
 */
async function triggerTransactionSync(plaidItemId) {
  // Fetch item details
  const { data: item, error } = await supabase
    .from('plaid_items')
    .select('plaid_access_token, user_id, sync_cursor')
    .eq('plaid_item_id', plaidItemId)
    .single();

  if (error || !item) {
    console.error('Error fetching item:', error);
    throw new Error(`Item not found: ${plaidItemId}`);
  }

  const { plaid_access_token, user_id, sync_cursor } = item;

  // Perform sync with retry logic
  await withRetry(async () => {
    return await syncTransactions(
      plaid_access_token,
      plaidItemId,
      user_id,
      sync_cursor
    );
  });

  console.log(`Transaction sync triggered for item ${plaidItemId}`);
}