#!/usr/bin/env node
/**
 * Migrate Admin Users to Unified System
 * 
 * WHAT: Converts existing admin users from 'users' collection to unified system
 * WHY: Unify admin and public user systems using appPermissions for access control
 * HOW: For each admin user, create/link publicUser entry and add appPermissions, through the
 *      write guard: dry run by default; --apply asks for the database name, then inserts.
 *      Existing records are never modified.
 *
 *   node scripts/migrate-admins-to-unified-system.mjs            # dry run
 *   node scripts/migrate-admins-to-unified-system.mjs --apply    # write
 */

import { randomUUID } from 'node:crypto'
import { openWriteGuard, runGuarded, GuardError } from './lib/writeGuard.mjs'
import { isMain } from './lib/scriptCli.mjs'

const ADMIN_CLIENT_ID = 'sso-admin-dashboard'

export async function migrateAdmins({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  console.log('🔄 Migrating admin users to unified system...\n')
  const guard = await openWriteGuard({ script: 'migrate-admins-to-unified-system', argv, ...guardOptions })
  try {
    const db = guard.db
    const usersCollection = db.collection('users')
    const publicUsersCollection = db.collection('publicUsers')
    const appPermissionsCollection = db.collection('appPermissions')
    const oauthClientsCollection = db.collection('oauthClients')
    
    // WHAT: Verify SSO Admin OAuth client exists
    // WHY: Cannot create permissions without the client
    const adminClient = await oauthClientsCollection.findOne({ client_id: ADMIN_CLIENT_ID })
    if (!adminClient) {
      throw new GuardError('SSO Admin OAuth client not found; run node scripts/bootstrap-admin-client.mjs first', 1, 'not_found')
    }
    
    console.log('✅ SSO Admin OAuth client found\n')
    
    // WHAT: Fetch all admin users from old system
    const adminUsers = await usersCollection.find({}).toArray()
    
    if (adminUsers.length === 0) {
      console.log('ℹ️  No admin users found in users collection')
      return null
    }
    
    console.log(`📊 Found ${adminUsers.length} admin users to migrate\n`)
    
    const results = {
      created: 0,
      linked: 0,
      permissions_added: 0,
      skipped: 0,
      errors: [],
    }
    
    const now = new Date().toISOString()
    // WHAT: Users planned for insert in this run, so a second admin record with the same
    //       e-mail links to it instead of planning a duplicate.
    const plannedUsers = new Map()
    const plannedPermissions = new Set()
    
    // WHAT: Process each admin user
    for (const adminUser of adminUsers) {
      console.log(`\n👤 Processing: ${adminUser.email} (${adminUser.role})`)
      
      try {
        // WHAT: Check if user already exists in publicUsers
        let publicUser = plannedUsers.get(adminUser.email.toLowerCase()) || await publicUsersCollection.findOne({
          email: adminUser.email.toLowerCase()
        })
        
        if (publicUser) {
          console.log('   ✓ User exists in publicUsers collection')
          results.linked++
        } else {
          // WHAT: Create new publicUser entry
          // WHY: Admin user doesn't exist in public system yet
          // HOW: Create without password (will use magic link/social login)
          
          publicUser = {
            id: adminUser.id || randomUUID(), // Preserve UUID if exists
            email: adminUser.email.toLowerCase(),
            name: adminUser.name || adminUser.email.split('@')[0],
            passwordHash: null, // No password - must use magic link or social login
            status: 'active',
            emailVerified: true, // Assume admin emails are verified
            socialProviders: {},
            createdAt: adminUser.createdAt || now,
            updatedAt: now,
            lastLoginAt: adminUser.updatedAt || null,
            loginCount: 0,
          }
          
          await guard.insertOne('publicUsers', publicUser)
          plannedUsers.set(publicUser.email, publicUser)
          console.log('   ✓ publicUser entry planned')
          results.created++
        }
        
        // WHAT: Check if permission already exists
        const existingPermission = await appPermissionsCollection.findOne({
          userId: publicUser.id,
          clientId: ADMIN_CLIENT_ID,
        })
        
        if (existingPermission || plannedPermissions.has(publicUser.id)) {
          console.log('   ✓ Permission already exists')
          results.skipped++
          continue
        }
        
        // WHAT: Create appPermissions entry for SSO Admin
        // WHY: Grant admin access through permission system
        const permission = {
          userId: publicUser.id,
          clientId: ADMIN_CLIENT_ID,
          hasAccess: true,
          role: adminUser.role, // normalizeAdminRole() keeps this effectively canonical as 'admin'
          status: 'approved',
          grantedAt: now,
          grantedBy: 'migration-script',
          revokedAt: null,
          revokedBy: null,
        }
        
        await guard.insertOne('appPermissions', permission)
        plannedPermissions.add(publicUser.id)
        console.log(`   ✓ ${adminUser.role} permission for SSO Admin planned`)
        results.permissions_added++
        
      } catch (error) {
        console.error(`   ❌ Error: ${error.message}`)
        results.errors.push({
          email: adminUser.email,
          error: error.message,
        })
      }
    }
    
    // WHAT: Print migration summary
    console.log('\n' + '='.repeat(60))
    console.log('📋 Migration Summary')
    console.log('='.repeat(60))
    if (results.errors.length > 0) {
      results.errors.forEach((err) => console.log(`   - ${err.email}: ${err.error}`))
      throw new GuardError(`${results.errors.length} admin user(s) could not be planned; nothing written`, 1, 'plan_failed')
    }
    const report = await guard.apply()
    console.log(`Mode: ${report.mode}`)
    console.log(`✅ New publicUsers created:     ${results.created}`)
    console.log(`🔗 Existing publicUsers linked: ${results.linked}`)
    console.log(`🔑 Permissions added:           ${results.permissions_added}`)
    console.log(`⏭️  Skipped (already migrated): ${results.skipped}`)

    console.log('\nℹ️  Note: Old users collection is preserved for backward compatibility')
    return report
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => migrateAdmins())
}
