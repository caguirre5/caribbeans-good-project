# Sample request tracking

Requests are stored in `sampleRequests/{id}`, separate from commercial orders. Each item contains an inventory ID, a snapshot of farm/region/variety/harvest year/process/tasting notes, and a whole-number `quantity` of samples. No commercial bag weight, price, stock reservation or stock movement is created.

Requests start as `pending`. Admins can mark them `dispatched` or return them to `pending`, with a dispatch date, actor and status history. Status updates and their success log commit in the same Firestore transaction.

Admin-created requests are documented in [admin-samples.md](./admin-samples.md).
They use a protected backend endpoint, retain the actual administrator as
`createdBy`, and add a separate optional `customerUid`. Only that administrative
flow removes the six-sample limit; customer creation rules below are unchanged.

The form saves the request before attempting the existing `/email/sendCustomEmail` endpoint. Email outcomes are recorded separately; an email failure does not discard a saved request or invite the customer to submit it again. The existing developer/admin recipients are unchanged. Changing sample status does not send a new email.

Both staff and customer emails include each coffee's variety, farm, region, harvest year, process, tasting notes and sample quantity, plus the shipping details, sample type and any customer notes. Staff emails additionally include the saved request reference, Pending status and a portal link directing recipients to **Admin > Samples** to manage dispatch. This is part of the existing notification, not an additional email; customers do not receive admin instructions.

While submitting, the modal replaces the form with a loading state and prevents closing until the attempt finishes. On success, only the request confirmation/reference, any email warning and a Done button remain. If persistence fails, the form returns with the entered data intact. Keyboard focus stays within the modal and returns to its trigger when closed; the loader respects reduced-motion preferences.

## Sample availability

A coffee is available for samples only when `availableForSamples == true` and the caller has the same group access as in orders (`groupNames` is empty or the user is in `allowedUserIds`; admins/developers retain their existing exception). Commercial stock, reservations, bag weights and `isActive` do not limit samples. No sample stock is tracked or deducted. The existing limit of six samples per request and customer/address validation are unchanged.

The checkbox now treats a missing `availableForSamples` field as unchecked, consistently with the query and write rules. Existing explicit checked/unchecked values are preserved. No new catalogue or data migration is needed. The shared inventory helper's new `samplesOnly` option defaults to `false`, so prices, orders and contracts continue querying active inventory as before.

## Required Firestore rules

The deployed rules are not automatically changed by this repository. The complete replacement file is [firestore-with-samples.rules](./firestore-with-samples.rules). Publish the helpers and sampleRequests block below **inside** `match /databases/{database}/documents`, alongside the existing `isSignedIn()`, `isAdmin()` and `isDeveloper()` helpers. Also **replace** the inventoryItems read block as shown below so inactive sample-enabled coffees can be read with the same group protection. Keep the other collection rules unchanged. The existing `/systemLogs` permissions must continue to allow admin/developer creation; otherwise status changes deliberately fail without committing.

Replace the inventoryItems block, the validSampleItem and validSampleRequest helpers, and the sampleRequests create rule. Remove the old validSampleSlot and sampleQuantity helpers. The remaining status, notification and read rules stay the same. Compact schema/type checks avoid Firestore's expression limit for requests containing six varieties; regression tests also reject missing/extra fields and invalid metadata types.

```javascript
match /inventoryItems/{itemId} {
  allow read: if isAdmin() || isDeveloper() || (
    isSignedIn()
    && (resource.data.get('isActive', false) == true || resource.data.get('availableForSamples', false) == true)
    && (
      !('groupNames' in resource.data) || resource.data.groupNames.size() == 0
      || ('allowedUserIds' in resource.data && resource.data.allowedUserIds.hasAny([request.auth.uid]))
    )
  );
  allow create, update, delete: if isAdmin() || isDeveloper();
}
```

The missing-document `get` permission is needed for the idempotent create transaction. It does not allow reading another customer's existing request. Customers can only update notification metadata, never their request items, address or fulfilment status.

```javascript
function validSampleItem(index, canReadAll) {
  let item = request.resource.data.items[index];
  let inventory = get(/databases/$(database)/documents/inventoryItems/$(item.inventoryItemId)).data;
  // All nine required fields are checked below; exact size also rejects extra fields.
  return item.keys().size() == 9
    && item.inventoryItemId is string
    // Rules string concatenation is type-strict; every metadata field must be a string.
    && (item.varietyName + item.farm + item.region + item.variety + item.harvestYear + item.process + item.tastingNotes) is string
    && item.quantity is int && item.quantity >= 1
    && inventory.get('availableForSamples', false) == true
    && (canReadAll || request.auth.uid in inventory.get('allowedUserIds', [])
      || inventory.get('groupNames', []) == []);
}

function validSampleRequest(canReadAll) {
  let data = request.resource.data;
  let items = data.items;
  let address = data.address;
  // Field counts plus the required field checks preserve the schema with fewer evaluations.
  return data.keys().size() == 16
    && data.createdBy == request.auth.uid
    && data.customerEmail == request.auth.token.email
    && data.requestNo is string
    && data.customerName is string && data.customerName.size() > 0
    && data.phone is string && data.notes is string
    && address is map
    && address.keys().size() == 6
    && address.line1 is string && address.line1.size() > 0
    && address.line2 is string
    && address.city is string && address.city.size() > 0
    && address.region is string
    && address.postcode is string && address.postcode.size() > 0
    && address.country is string && address.country.size() > 0
    && data.sampleType in ['Green', 'Roasted']
    && data.status == 'pending'
    && data.dispatchedAt == null && data.dispatchedBy == null
    && data.createdAt == request.time && data.updatedAt == request.time
    && data.notifications == {'status': 'pending'}
    && items is list && items.size() >= 1 && items.size() <= 6
    && validSampleItem(0, canReadAll)
    && (items.size() < 2 || validSampleItem(1, canReadAll))
    && (items.size() < 3 || validSampleItem(2, canReadAll))
    && (items.size() < 4 || validSampleItem(3, canReadAll))
    && (items.size() < 5 || validSampleItem(4, canReadAll))
    && (items.size() < 6 || validSampleItem(5, canReadAll))
    && data.totalSamples is int && data.totalSamples <= 6
    && data.totalSamples == items[0].quantity
      + (items.size() > 1 ? items[1].quantity : 0)
      + (items.size() > 2 ? items[2].quantity : 0)
      + (items.size() > 3 ? items[3].quantity : 0)
      + (items.size() > 4 ? items[4].quantity : 0)
      + (items.size() > 5 ? items[5].quantity : 0);
}

match /sampleRequests/{sampleId} {
  allow get: if isSignedIn() && (
    !exists(/databases/$(database)/documents/sampleRequests/$(sampleId))
    || resource.data.createdBy == request.auth.uid
    || resource.data.get('customerUid', null) == request.auth.uid
    || isAdmin() || isDeveloper()
  );
  allow list: if isSignedIn() && (
    resource.data.createdBy == request.auth.uid || resource.data.get('customerUid', null) == request.auth.uid || isAdmin() || isDeveloper()
  );
  allow create: if isSignedIn() && ((isAdmin() || isDeveloper()) ? validSampleRequest(true) : validSampleRequest(false));

  allow update: if isSignedIn() && (
    (
      (isAdmin() || isDeveloper())
      && request.resource.data.diff(resource.data).affectedKeys().hasOnly([
        'status', 'dispatchedAt', 'dispatchedBy', 'updatedAt', 'statusHistory'
      ])
      && request.resource.data.status in ['pending', 'dispatched']
      && request.resource.data.updatedAt == request.time
      && request.resource.data.statusHistory is list
      && (
        (request.resource.data.status == 'pending'
          && request.resource.data.dispatchedAt == null
          && request.resource.data.dispatchedBy == null)
        || (request.resource.data.status == 'dispatched'
          && request.resource.data.dispatchedAt == request.time
          && request.resource.data.dispatchedBy == request.auth.uid)
      )
    )
    || (
      resource.data.createdBy == request.auth.uid
      && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['notifications', 'updatedAt'])
      && request.resource.data.updatedAt == request.time
      && request.resource.data.notifications.keys().hasOnly(['status', 'failedRecipients', 'attemptedAt'])
      && request.resource.data.notifications.keys().hasAll(['status', 'failedRecipients', 'attemptedAt'])
      && request.resource.data.notifications.status in ['sent', 'partial', 'failed']
      && request.resource.data.notifications.failedRecipients is list
      && request.resource.data.notifications.failedRecipients.size() <= 4
      && request.resource.data.notifications.attemptedAt == request.time
    )
  );
  allow delete: if false;
}
```

No historical records can be created automatically from previously sent emails; tracking starts with new requests after these rules are published. To verify: submit a request as an ordinary signed-in user, check **Admin > Samples > Pending**, inspect the coffee snapshots/address, and confirm dispatch. Deny a write or mock an email error and confirm no email is sent before saving, and a saved request remains saved after an email failure.
