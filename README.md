# Sowaka — Performance Evaluation Tool

Hi! Thanks for the opportunity. Here is my submission for the Performance Evaluation Tool assignment.

To make it as easy as possible for you to test, I built this using zero dependencies. It uses standard Node.js (just the built-in `http` and `fs` modules) with a local JSON file as the database, and plain HTML/CSS/JS for the frontend. You don't need to run `npm install` or set up MongoDB to review my work.

## How to run it

1. Open your terminal in the project folder.
2. Run `node server.js`
3. Open `http://localhost:3000` in your browser.

*Note: On the first run, the app automatically copies seed data from `data/db.seed.json` to `data/db.json`. If you ever want to reset the data, just delete `data/db.json` and restart the server.*

## Test Accounts (No password required for pilot)

You can log in with these emails to test the different views:

**Ashoka Textiles (Deep Hierarchy):**

- `priya@ashokatextiles.com` (Manager who also has a manager)
- `rohan@ashokatextiles.com` (Priya's manager)
- `kavita@ashokatextiles.com` (HR View)
- `deepak@ashokatextiles.com` (Employee under Priya)

**Bright Path Consulting (Flat Hierarchy):**

- `arjun@brightpath.com` (Founder / Direct manager of everyone)
- `pooja@brightpath.com` (HR View)
- `neha@brightpath.com` (Employee under Arjun)

## Data Model & Approach

Here is the database schema I designed to handle the different company structures:

```text
companies        (id, name)
users            (id, companyId, name, email, role, managerId)
                 // role: 'employee' | 'hr'
                 // managerId: foreign key to users.id (nullable)
parameters       (id, name) // The 5 fixed parameters
feedbackEntries  (id, companyId, employeeId, givenById, month, parameterId, score, comment)
```

**How I handled the different hierarchies:**
Instead of creating a separate "Manager" role, I used a self-referencing `managerId` in the `users` table.

- For Ashoka Textiles, Priya's `managerId` points to Rohan, and her team's `managerId` points to her.
- For Bright Path, all employees simply have their `managerId` pointing to the Founder, and the Founder's `managerId` is `null`.
- The UI automatically shows the "My Team" tab to any user who has other users pointing to them.

**Why I structured `feedbackEntries` this way:**
Instead of saving one giant review document per month, I saved one row per *parameter* per month. This makes it very easy to track partial submissions (e.g., if a manager fills out 3 parameters and saves it for later). HR knows a review is "Completed" only when all 5 parameter rows exist for that employee's current month.

## Assumptions Made

- **Authentication:** Since this is a pilot demo, I skipped password hashing and JWTs. The login page just takes an email, checks the database, and routes the user based on their company and role.
- **Evaluation Cycle:** Evaluations are strictly monthly.
- **HR Scope:** An HR user (like Kavita) can only see the completion status for their specific `companyId`. They cannot give or receive feedback.
- **Missing Feedback Logic:** The HR dashboard checks who hasn't submitted feedback for the *current* month. I left July 2026 empty in the seed data so the HR pending view has real data to show you out of the box.
