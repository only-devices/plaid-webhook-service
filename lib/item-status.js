import { supabase } from './supabase.js';

/**
 * Update plaid_items status and error message
 */
export async function updateItemStatus(plaidItemId, status, errorMessage = null) {
  const { error } = await supabase
    .from('plaid_items')
    .update({
      status,
      error_message: errorMessage,
      updated_at: new Date().toISOString()
    })
    .eq('plaid_item_id', plaidItemId);

  if (error) {
    console.error('Error updating item status:', error);
    throw error;
  }

  console.log(`Updated item ${plaidItemId} status to ${status}`);
}

/**
 * Update sync status and cursor after successful sync
 */
export async function updateSyncStatus(plaidItemId, cursor, status = 'completed') {
  const { error } = await supabase
    .from('plaid_items')
    .update({
      sync_cursor: cursor,
      last_sync_at: new Date().toISOString(),
      sync_status: status,
      updated_at: new Date().toISOString()
    })
    .eq('plaid_item_id', plaidItemId);

  if (error) {
    console.error('Error updating sync status:', error);
    throw error;
  }

  console.log(`Updated sync cursor for item ${plaidItemId}`);
}