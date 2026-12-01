import assert from 'node:assert/strict';
import {
  displayMemberName,
  planAccountDeletion,
  type DeletionMembership,
} from '../src/lib/account-deletion';
import { en } from '../src/lib/i18n/dictionaries/en';
import { el } from '../src/lib/i18n/dictionaries/el';

/*
 * Ticket #19, pure seam: which budgets a deleting account takes with it, which budgets it must
 * refuse to leave, and how history authored by a deleted account is labelled.
 */

const membership = (
  walletId: string,
  role: string,
  memberCount: number,
  walletName = walletId,
  ownerCount = 1
): DeletionMembership => ({ walletId, walletName, role, memberCount, ownerCount });

function run() {
  console.log('🧪 Starting account deletion plan suite...\n');

  /* A budget where the account is the only member goes with it, whatever role it had. */
  assert.deepEqual(planAccountDeletion([membership('solo', 'OWNER', 1)]), {
    blocked: [],
    soloWalletIds: ['solo'],
    sharedWalletIds: [],
  });
  assert.equal(planAccountDeletion([membership('solo', 'MEMBER', 1)]).soloWalletIds.length, 1);
  assert.deepEqual(planAccountDeletion([]), { blocked: [], soloWalletIds: [], sharedWalletIds: [] });
  assert.deepEqual(
    planAccountDeletion([membership('empty-count', 'OWNER', 0)]).soloWalletIds,
    ['empty-count'],
    'a budget with no recorded members is treated as solo'
  );
  console.log('✓ Test 1: budgets the account alone belongs to are deleted with it');

  /* A sole owner of a budget that still has members would strand them: that deletion is blocked. */
  const blocked = planAccountDeletion([membership('household', 'OWNER', 3, 'Σπίτι')]);
  assert.deepEqual(blocked.blocked, [{ id: 'household', name: 'Σπίτι' }]);
  assert.deepEqual(blocked.soloWalletIds, []);
  assert.deepEqual(blocked.sharedWalletIds, []);
  console.log('✓ Test 2: sole owner of a shared budget is blocked, with the budget named');

  /* A member, a viewer or one of several owners simply leaves; the shared history stays. */
  for (const role of ['MEMBER', 'VIEWER']) {
    const plan = planAccountDeletion([membership('household', role, 2)]);
    assert.deepEqual(plan.blocked, [], `${role} is not blocked`);
    assert.deepEqual(plan.sharedWalletIds, ['household'], `${role} leaves the shared budget`);
  }
  const coOwner = planAccountDeletion([membership('household', 'OWNER', 2, 'household', 2)]);
  assert.deepEqual(coOwner.blocked, [], 'an owner who is not the only owner may leave');
  assert.deepEqual(coOwner.sharedWalletIds, ['household']);
  console.log('✓ Test 3: members, viewers and co-owners leave their shared budgets intact');

  /* One plan covers everything the account touches, in a stable order. */
  const mixed = planAccountDeletion([
    membership('a', 'OWNER', 2, 'A'),
    membership('solo', 'OWNER', 1, 'Solo'),
    membership('b', 'MEMBER', 4, 'B'),
    membership('c', 'OWNER', 3, 'C'),
  ]);
  assert.deepEqual(
    mixed.blocked.map((b) => b.id),
    ['a', 'c']
  );
  assert.deepEqual(mixed.soloWalletIds, ['solo']);
  assert.deepEqual(mixed.sharedWalletIds, ['b']);
  console.log('✓ Test 4: solo, blocked and shared budgets are split in one plan');

  /* Deleted accounts keep their history under the localized fallback label. */
  assert.equal(displayMemberName({ name: 'Elena' }, 'Former member'), 'Elena');
  assert.equal(displayMemberName({ name: '  ' }, 'Former member'), 'Former member');
  assert.equal(displayMemberName(null, 'Former member'), 'Former member');
  assert.equal(displayMemberName(undefined, 'Πρώην μέλος'), 'Πρώην μέλος');
  console.log('✓ Test 5: a missing author renders as the former-member label');

  /* The dictionary carries every label the two pages and the profile section render. */
  assert.equal(en.common.formerMember, 'Former member');
  assert.equal(el.common.formerMember, 'Πρώην μέλος');
  for (const key of [
    'title',
    'subtitle',
    'updated',
    'accountDataTitle',
    'accountDataBody',
    'cameraTitle',
    'cameraBody',
    'notificationsTitle',
    'notificationsBody',
    'sharedBudgetsTitle',
    'sharedBudgetsBody',
    'retentionTitle',
    'retentionBody',
    'rightsTitle',
    'rightsBody',
    'contactTitle',
    'contactBody',
  ] as const) {
    assert.ok(en.privacy[key]?.trim(), `en.privacy.${key} is written`);
    assert.ok(el.privacy[key]?.trim(), `el.privacy.${key} is written`);
  }
  assert.match(el.privacy.cameraBody, /συσκευ/i, 'Greek policy says the scan happens on the device');
  assert.match(el.privacy.notificationsBody, /συσκευ/i, 'Greek policy says notifications stay on the device');
  assert.match(en.privacy.notificationsBody, /on (your|the) device/i);
  console.log('✓ Test 6: the privacy policy covers account data, camera scanning and local notifications');

  for (const key of [
    'title',
    'subtitle',
    'signedOutTitle',
    'signedOutBody',
    'signInToDelete',
    'sectionTitle',
    'sectionBody',
    'passwordLabel',
    'passwordPlaceholder',
    'confirmLabel',
    'confirmHint',
    'deleteButton',
    'deleting',
    'passwordRequired',
    'wrongPassword',
    'blockedTitle',
    'blockedBody',
    'soloNotice',
    'sharedNotice',
    'successToast',
    'failed',
    'mockModeNote',
    'privacyLink',
  ] as const) {
    assert.ok(en.deleteAccount[key]?.trim(), `en.deleteAccount.${key} is written`);
    assert.ok(el.deleteAccount[key]?.trim(), `el.deleteAccount.${key} is written`);
  }
  console.log('✓ Test 7: the deletion section and public page carry their copy in both languages');

  console.log('\n✅ Account deletion plan suite passed');
}

run();
