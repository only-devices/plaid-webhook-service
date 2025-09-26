import { supabase } from '../lib/supabase.js';
import { syncTransactions } from '../lib/sync-transactions.js';
import { withRetry } from '../lib/retry.js';

/**
 * Vercel Edge Function: Receives Supabase Database Webhook
 * Triggered on INSERT or UPDATE of plaid_items table
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const payload = req.body;
    console.log('Received Supabase webhook:', JSON.stringify(payload, null, 2));

    const { type, table, record } = payload;

    // Validate payload
    if (table !== 'plaid_items') {
      return res.status(400).json({ error: 'Invalid table' });
    }

    if (!['INSERT', 'UPDATE'].includes(type)) {
      return res.status(400).json({ error: 'Invalid event type' });
    }

    const { 
      plaid_item_id, 
      plaid_access_token, 
      user_id, 
      sync_cursor,
      sync_status 
    } = record;

    // Only process if sync_status is 'pending'
    if (sync_status !== 'pending') {
      console.log(`Skipping sync - status is ${sync_status}`);
      return res.status(200).json({ 
        message: 'Skipped - not pending',
        plaid_item_id 
      });
    }

    if (!plaid_item_id || !plaid_access_token || !user_id) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Perform transaction sync with retry logic
    const result = await withRetry(async () => {
      return await syncTransactions(
        plaid_access_token,
        plaid_item_id,
        user_id,
        sync_cursor
      );
    });

    console.log(`Sync completed successfully:`, result);

    return res.status(200).json({
      success: true,
      plaid_item_id,
      ...result
    });

  } catch (error) {
    console.error('Sync item error:', error);
    
    return res.status(500).json({
      error: 'Sync failed',
      message: error.message
    });
  }
}