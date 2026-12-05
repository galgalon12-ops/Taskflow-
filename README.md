# Taskflow

Taskflow is a personal task board with To do, In progress, and Done columns. Select a task to edit it or drag it to a different column. Search and priority filters help find tasks, and the progress bar counts completed tasks across the whole board.

## Run locally

From this directory, run `npm start` with Node.js 20 or later, then open `http://localhost:3000`. Set `PORT` to use a different port. There are no packages to install.

Sample tasks appear on the first visit. Task changes are saved in the current browser for the current site.

## Import Google Tasks

At [Google Takeout](https://takeout.google.com/), export only Tasks. Unzip the download, then select **Import Google Tasks** in Taskflow and choose `Takeout/Tasks/Tasks.json`.

Taskflow reads the file locally and imports titles, notes, due dates, original list names, completion status, and stars as high priority. **Lists** stacks the lists vertically. **Board** places each list in a separate column. Both views nest subtasks under their parent. Imports are one-time copies. Recurrence rules and reminders are outside this import.

Reimport the same file to refresh Google Tasks parent links and sibling order without duplicating tasks or replacing local edits. The import summary reports how many subtasks have a matching parent.

Right-click a task and choose **Move to list** to change its list or parent. Moving a task also moves its subtasks. Manual moves are kept when you import the Google file again.

Lists start collapsed when Taskflow opens. **New list** creates an empty list that you can move tasks into.

In **Board**, use the scroll control above the columns to reach offscreen lists. Drag a task above or below another task to change its order. On a touchscreen, drag by the dotted handle. Dragging a parent task keeps its subtasks with it.

Drag a list by its heading or dotted handle to rearrange the Board columns. **Done** moves a task to **Deleted tasks** at the bottom of its list. **Undelete** brings the task back with its previous status.

Double-click a list name to rename it. Select a task to see its notes, status, priority, or imported due date in the editor.

## Backup and restore

Open **Backup → Download backup** in the browser that contains your Taskflow data. The JSON includes tasks, deleted items, custom lists, list order, and renamed lists. Use **Backup → Restore backup** on another device or site address to restore it. The backup is read and written in the browser.

## GitHub Pages

Publish the repository's default branch from the root directory in **Settings → Pages**. GitHub Pages serves the static files directly. The Node server is for local development and previews.

## Firebase cloud sync

1. In Firebase Console, add Firebase to your existing Google Cloud project or choose a Firebase project you own. Register a Web app and put its public web configuration in `firebase-config.js`. Do not add service-account keys or other private credentials to the repository.
2. In **Authentication → Sign-in method**, enable Google. In **Authentication → Settings → Authorized domains**, add `galgalon12-ops.github.io` for the published app.
3. Create the default **Cloud Firestore** database if needed. Publish `firestore.rules` using the Rules tab or `firebase deploy --only firestore:rules --project PROJECT_ID`. If this project serves other apps, merge the `taskflowWorkspaces` match block into its existing rules and verify that no broader match grants access to that collection.
4. After deploying the web configuration, open **Cloud account → Sign in with Google**. The app opens your Firestore workspace, or an empty board for a new account. To move browser tasks, select **Local** and download a backup, then switch to **Cloud** and restore it. Restoring replaces the selected workspace.

Taskflow opens in **Cloud** mode and saves edits to Firestore. Sign-in lasts for the current page session. Select **Local** to work with this browser's data. Firestore stops syncing in Local mode. Taskflow refuses to overwrite a newer revision saved by another device. If that happens, download any unsynced work before using **Load cloud version**.

Use the minus or plus by a list name to collapse or expand it, or choose **Collapse all** to collapse every list. In an expanded list, **Delete all** selects that list's active tasks. Uncheck the tasks you want to keep, then choose **Delete selected**. **Undelete all** restores deleted tasks in that list, including tasks deleted individually.

When a Google list is collapsed, **Delete list** moves the entire list to **Deleted lists**. Restoring the list keeps the previous deletion state of its individual tasks.
