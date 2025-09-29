import { supabase } from '../lib/supabase.js';
import { plaidClient } from '../lib/plaid-client.js';

/**
 * Vercel Edge Function: Delete Plaid items, accounts, and transactions
 * Supports multiple deletion scenarios based on provided parameters
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { access_token, item_id, account_id, user_id } = req.body;

    // Validate required access_token
    if (!access_token) {
      return res.status(400).json({ error: 'access_token is required' });
    }

    console.log('Delete request received:', { 
      has_access_token: !!access_token,
      item_id, 
      account_id, 
      user_id 
    });

    let result;

    if (user_id) {
      // Case 4: Delete by user_id
      result = await deleteByUserId(user_id, access_token);
    } else if (account_id) {
      // Case 3: Delete by account_id
      result = await deleteByAccountId(account_id, access_token);
    } else if (item_id) {
      // Case 2: Delete by item_id (with Plaid API call)
      result = await deleteByItemId(item_id, access_token);
    } else {
      // Case 1: Delete all by access_token
      result = await deleteByAccessToken(access_token);
    }

    return res.status(200).json({
      success: true,
      message: 'Deletion completed successfully',
      ...result
    });

  } catch (error) {
    console.error('Delete operation error:', error);
    
    return res.status(500).json({
      error: 'Delete operation failed',
      message: error.message
    });
  }
}

/**
 * Case 1: Delete all records by access_token
 */
async function deleteByAccessToken(access_token) {
  console.log('Deleting all records by access_token');

  // Get the item_id for this access_token
  const { data: item, error: itemError } = await supabase
    .from('plaid_items')
    .select('plaid_item_id')
    .eq('plaid_access_token', access_token)
    .single();

  if (itemError) {
    throw new Error(`Item not found for access_token: ${itemError.message}`);
  }

  const item_id = item.plaid_item_id;

  // Delete in order: transactions -> accounts -> items
  const transactionResult = await supabase
    .from('plaid_transactions')
    .delete()
    .eq('plaid_item_id', item_id);

  const accountResult = await supabase
    .from('plaid_accounts')
    .delete()
    .eq('plaid_item_id', item_id);

  const itemResult = await supabase
    .from('plaid_items')
    .delete()
    .eq('plaid_item_id', item_id);

  // Check for errors
  if (transactionResult.error) {
    throw new Error(`Failed to delete transactions: ${transactionResult.error.message}`);
  }
  if (accountResult.error) {
    throw new Error(`Failed to delete accounts: ${accountResult.error.message}`);
  }
  if (itemResult.error) {
    throw new Error(`Failed to delete item: ${itemResult.error.message}`);
  }

  return {
    deleted_transactions: transactionResult.count || 0,
    deleted_accounts: accountResult.count || 0,
    deleted_items: itemResult.count || 0
  };
}

/**
 * Case 2: Delete by item_id (with Plaid API call)
 */
async function deleteByItemId(item_id, access_token) {
  console.log(`Deleting item ${item_id} with Plaid API call`);

  try {
    // Call Plaid's item/remove API
    const plaidResponse = await plaidClient.itemRemove({
      access_token: access_token
    });

    console.log('Plaid item/remove successful:', plaidResponse.data);

    // If Plaid call succeeds, proceed with database deletions
    const transactionResult = await supabase
      .from('plaid_transactions')
      .delete()
      .eq('plaid_item_id', item_id);

    const accountResult = await supabase
      .from('plaid_accounts')
      .delete()
      .eq('plaid_item_id', item_id);

    const itemResult = await supabase
      .from('plaid_items')
      .delete()
      .eq('plaid_item_id', item_id);

    // Check for errors
    if (transactionResult.error) {
      throw new Error(`Failed to delete transactions: ${transactionResult.error.message}`);
    }
    if (accountResult.error) {
      throw new Error(`Failed to delete accounts: ${accountResult.error.message}`);
    }
    if (itemResult.error) {
      throw new Error(`Failed to delete item: ${itemResult.error.message}`);
    }

    return {
      plaid_removed: true,
      deleted_transactions: transactionResult.count || 0,
      deleted_accounts: accountResult.count || 0,
      deleted_items: itemResult.count || 0
    };

  } catch (plaidError) {
    console.error('Plaid item/remove failed:', plaidError);
    throw new Error(`Plaid API call failed: ${plaidError.message}`);
  }
}

/**
 * Case 3: Delete by account_id (skip Plaid API)
 */
async function deleteByAccountId(account_id, access_token) {
  console.log(`Deleting account ${account_id} and related transactions`);

  // First, get the item_id for this account
  const { data: account, error: accountError } = await supabase
    .from('plaid_accounts')
    .select('plaid_item_id')
    .eq('plaid_account_id', account_id)
    .single();

  if (accountError) {
    throw new Error(`Account not found: ${accountError.message}`);
  }

  const item_id = account.plaid_item_id;

  // Check how many accounts exist for this item_id
  const { data: allAccounts, error: countError } = await supabase
    .from('plaid_accounts')
    .select('plaid_account_id')
    .eq('plaid_item_id', item_id);

  if (countError) {
    throw new Error(`Failed to count accounts: ${countError.message}`);
  }

  const accountCount = allAccounts?.length || 0;
  console.log(`Found ${accountCount} accounts for item ${item_id}`);

  // If this is the only account for the item, run the full item removal process
  if (accountCount === 1) {
    console.log(`Only one account found for item ${item_id}, running full item removal`);
    return await deleteByItemId(item_id, access_token);
  }

  // Otherwise, just delete this specific account and its transactions
  const transactionResult = await supabase
    .from('plaid_transactions')
    .delete()
    .eq('plaid_account_id', account_id);

  const accountResult = await supabase
    .from('plaid_accounts')
    .delete()
    .eq('plaid_account_id', account_id);

  // Check for errors
  if (transactionResult.error) {
    throw new Error(`Failed to delete transactions: ${transactionResult.error.message}`);
  }
  if (accountResult.error) {
    throw new Error(`Failed to delete account: ${accountResult.error.message}`);
  }

  return {
    deleted_transactions: transactionResult.count || 0,
    deleted_accounts: accountResult.count || 0,
    note: 'Account-only deletion (item has other accounts)'
  };
}

/**
 * Case 4: Delete by user_id
 */
async function deleteByUserId(user_id, access_token) {
  console.log(`Deleting all data for user ${user_id}`);

  // First, mark the user as deleted in profiles table
  const profileResult = await supabase
    .from('profiles')
    .update({ deleted: true })
    .eq('user_id', user_id);

  if (profileResult.error) {
    throw new Error(`Failed to mark user as deleted: ${profileResult.error.message}`);
  }

  // Get all item_ids for this user
  const { data: items, error: itemsError } = await supabase
    .from('plaid_items')
    .select('plaid_item_id')
    .eq('user_id', user_id);

  if (itemsError) {
    throw new Error(`Failed to fetch user items: ${itemsError.message}`);
  }

  if (!items || items.length === 0) {
    return {
      user_marked_deleted: true,
      deleted_transactions: 0,
      deleted_accounts: 0,
      deleted_items: 0
    };
  }

  const item_ids = items.map(item => item.plaid_item_id);
  console.log(`Found ${item_ids.length} items for user ${user_id}`);

  // Delete all transactions for these items
  const transactionResult = await supabase
    .from('plaid_transactions')
    .delete()
    .in('plaid_item_id', item_ids);

  // Delete all accounts for these items
  const accountResult = await supabase
    .from('plaid_accounts')
    .delete()
    .in('plaid_item_id', item_ids);

  // Delete all items for this user
  const itemResult = await supabase
    .from('plaid_items')
    .delete()
    .eq('user_id', user_id);

  // Check for errors
  if (transactionResult.error) {
    throw new Error(`Failed to delete transactions: ${transactionResult.error.message}`);
  }
  if (accountResult.error) {
    throw new Error(`Failed to delete accounts: ${accountResult.error.message}`);
  }
  if (itemResult.error) {
    throw new Error(`Failed to delete items: ${itemResult.error.message}`);
  }

  return {
    user_marked_deleted: true,
    deleted_transactions: transactionResult.count || 0,
    deleted_accounts: accountResult.count || 0,
    deleted_items: itemResult.count || 0
  };
}
