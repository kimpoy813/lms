# Discenda User Manual

**A practical guide for students, teachers and administrators**  
Version 1.2 · 10 December 2026

> This manual describes the Discenda web application. Screenshots are genuine captures of the running application using seeded demo accounts; names, classes, dates, counts and scores are sample data. Your school may rename the institution, restrict features, or leave optional services (such as e-mail, AI authoring, or an external code judge) unconfigured. Menus also vary by role and class permissions.

## Contents

1. [Getting started](#1-getting-started)
2. [Using the application](#2-using-the-application)
3. [Student guide](#3-student-guide)
4. [Teacher guide](#4-teacher-guide)
5. [Administrator guide](#5-administrator-guide)
6. [Privacy, safety and troubleshooting](#6-privacy-safety-and-troubleshooting)
7. [Quick reference](#7-quick-reference)

# 1. Getting started

## 1.1 What Discenda does

Discenda is a learning management system for schools and colleges. It brings together class materials, assignments, quizzes, attendance, grades, communication and school administration. A person's role determines which actions and information are available:

- **Student** — joins classes, studies published materials, submits work, takes quizzes, checks in, views released grades and communicates with teachers.
- **Teacher** — manages assigned classes and learning activities, evaluates work, manages attendance and gradebooks, and communicates with students.
- **Administrator** — manages the institution's accounts, academic catalogue, enrolment, settings and permissions. Administrators can also access class-management functions.

### Choose your quick-start path

- **Student:** sign in → open **My classes** → accept an invitation or join with a class code → open a class → check announcements and due work → study a lesson or submit an assignment.
- **Teacher:** sign in → open **Classes** → check class **Settings** and **People** → publish lessons/resources → create assignments/quizzes → plan attendance and gradebook release.
- **Administrator:** sign in → review the setup checklist on the **Dashboard** → build the academic catalogue → add users → create classes/enrol students → review **Settings** and **Permissions**.

If you're looking for one task, use the **Quick reference** at the end. Feature availability depends on your account role and permissions.

### The words used in this guide

- **Institution** — the school or college using Discenda.
- **Course** — the catalogue subject (for example, Introduction to Computing). A **class** is a particular course offering for a term/section, with a teacher, roster and schedule.
- **Enrollment** — membership of a student in a class. An invitation or pending join request is not yet active enrollment.
- **Module and lesson** — a module groups related lessons; a lesson is an individual learning page.
- **Draft, scheduled and published** — a draft is private to its author/teacher; scheduled content becomes available at its release time; published content is available to its audience subject to dates and prerequisites.
- **Points and weights** — points measure performance on one item; weights determine how categories or grading periods contribute to a final grade.
- **Returned and released** — returned work gives a student access to feedback/score; released grades make a grading period's grade visible. A teacher may save a score before returning it.

## 1.2 Sign in and account setup

1. Open the Discenda address supplied by your school. Use the current browser version and, for QR/GPS attendance, a secure HTTPS connection.
2. Sign in using your school e-mail and password. Passwords are case-sensitive.
3. If this is your first sign-in from an invitation, follow the invitation link and set a password. Change a temporary or shared password promptly.
4. If sign-in is unavailable, use **Forgot password** if your school has configured e-mail. If the site says e-mail is not configured, contact your school's administrator; reset messages cannot be delivered by the app in that setup.
5. Students may be able to register themselves. Teacher self-registration may require administrator approval before the account can be used. Some schools disable public registration and issue invitations instead.
   - A teacher registering chooses their **department** and their **campus**. The campus is required once the school has campuses set up; a department that already names its campus selects it for you. Both can be changed later on **Profile**.
6. E-mail verification is shown only when enabled by the institution.

An account may be temporarily locked after repeated unsuccessful sign-ins. Wait for the displayed period or ask an administrator for help; do not repeatedly retry guessed passwords.

![Discenda sign-in page.](manual-assets/account-sign-in.png)

*Figure 1. Discenda sign-in page. This genuine application screenshot contains illustrative demo data.*

## 1.3 First sign-in checklist

- Open **Profile and security** from your account menu. Confirm your name and contact details, add an avatar if desired, and review password/security options.
- Open the notification bell and **Notifications** page to learn where announcements, grades, requests and reminders appear.
- Choose your colour theme from the sun/moon menu: light, dark, or match your device.
- Use the global search (magnifying-glass button) to find classes and available learning items.
- On a phone, use the menu button to open the same navigation as the desktop sidebar. The layout adapts to smaller screens.

## 1.4 Profile, security and notifications

Open **Profile and security** from the account menu. You can update personal details that your role is allowed to edit and upload/remove a profile picture. E-mail and school ID numbers are usually managed by the administrator. Teachers may also maintain position, specialization, consultation hours and a short biography.

Use the **Password** section to change your password; changing it signs out other devices. In **Where you are signed in**, review active sessions and sign out a device you do not recognize. Turn on e-mail notifications only if the institution has working e-mail. Use the push-notification card to opt in on a supported device; browser permission and a configured push service are required. Notifications still appear inside Discenda.

The **Your data** area links to the privacy notice. Ask the school's registrar/data protection contact about record correction, export or deletion requests.

![Profile and security settings](manual-assets/student-profile-security.png)

*Figure 2. Student profile and security settings. Account options vary by role and institution.*

![In-app notifications](manual-assets/student-notifications.png)

*Figure 3. Notification history and filters.*

## 1.5 Installation and sign-out

On supported browsers, **Install app** in the account menu adds Discenda to the device's home screen or app launcher. It is still the same account and web application. Use **Sign out** when sharing a device.

# 2. Using the application

## 2.1 Navigation and common controls

The role-specific sidebar is the main way to move around. The top bar contains search, the notification bell, theme controls and your account menu. Inside a class, the coloured class header shows the class, course, teacher, schedule and room; tabs lead to the class areas.

Most lists provide search, filters, status badges, menus for actions and pagination. Forms show validation errors beside the field that needs attention. Save or Post confirms a change; Cancel closes a form without saving. Destructive actions use a confirmation step. If something appears out of date after an action, refresh the page or revisit the item; changes may take a moment to sync.

### Where features live

| Role | Main navigation | Inside a class |
|---|---|---|
| Student | Dashboard, My classes, Check in, Grades, Coding practice; Announcements, Messages, Calendar, Consultations | Overview, Lessons, Assignments, Quizzes, Attendance, Grades, Discussions, Resources, Announcements, People (if visible) |
| Teacher | Dashboard, Classes, Question banks, Rubrics, Coding problems, AI studio; Announcements, Messages, Calendar, Consultations | Overview, Lessons, Assignments, Quizzes, Attendance, Gradebook, Discussions, Resources, Announcements, People, Analytics, Settings |
| Administrator | Dashboard, Users, Classes, Enrolment, Academic catalogue; Announcements, Messages, Calendar; Permissions, Settings, Audit log | Administrators can also open and manage classes, subject to their permissions. |

The notification bell opens recent alerts and **Notifications**; **Profile and security** and **Sign out** are in the account menu. Your exact menu can be shorter if a feature is disabled or you lack permission. On a phone, open the menu button to see the same role-specific pages.

## 2.2 Dashboard

The dashboard is a role-aware summary, not a substitute for the detailed class pages. Students see class and study reminders, upcoming or overdue work, recent announcements and grade-related items. Teachers see a summary of their classes and the work, requests or attendance items that need attention. Administrators see institution-level activity and setup information. Select a card or link to open the corresponding record.

![Student dashboard showing classes, to-do items, today's schedule, recent grades and announcements](manual-assets/student-dashboard.png)

*Figure 4. Student dashboard in the Discenda demo environment. The counts and names are sample data; your view reflects your own account.*

![Teacher dashboard with class activity and items needing attention.](manual-assets/teacher-dashboard.png)

*Figure 5. Teacher dashboard with class activity and items needing attention. The interface and sample data may differ at your school.*

![Administrator dashboard and institutional setup guide.](manual-assets/admin-dashboard-setup.png)

*Figure 6. Administrator dashboard and institutional setup guide. The interface and sample data may differ at your school.*

## 2.3 Notifications

The bell shows recent alerts and an unread count. Selecting an alert marks it read and opens the linked announcement, grade, request, quiz attempt or other item when a link is provided. Choose **See all notifications** to browse the history, filter to unread items, mark all as read, or delete an item. Real-time alerts can appear while the app is open. Web push and e-mail depend on device/browser permissions and institutional configuration; in-app notifications remain the primary record.

## 2.4 Search, calendar and messages

- **Search** finds items you are allowed to access, such as classes, modules, lessons, assignments, quizzes, announcements, resources and people. Results respect role and class access.
- **Calendar** shows class meetings, assignment due dates, quiz closing dates, consultations and events in a month view. Select a day to see its items, use **Today** or the arrows to move around, and export the visible date range as an `.ics` file for another calendar app. Times use the school's configured time zone. Everyone can add personal events; teachers can also add events for one class or affected classes; administrators may also post institution-wide events. Students see events relevant to their classes or the whole school. A teacher's leave notice can notify affected students. Check the source assignment/class for the latest instructions.
- **Messages** supports direct conversations. Open a conversation to read and reply; unread conversations are indicated in navigation. Use class discussions for questions meant for the class rather than private messages.
- **Consultations** supports teacher/student appointment booking. Teachers publish dated slots with a time, place/note and capacity. Students choose an available slot and may add a topic; canceling a booking notifies the teacher. Teachers can remove a slot, which notifies students who booked it. The exact actions shown depend on the slot status and the user's role.

![Student calendar with class events and deadlines.](manual-assets/student-calendar.png)

*Figure 7. Student calendar with class events and deadlines. The interface and sample data may differ at your school.*

![Student direct-message inbox.](manual-assets/student-messages.png)

*Figure 8. Student direct-message inbox. The interface and sample data may differ at your school.*

![Student consultation slots and booking status.](manual-assets/student-consultations.png)

*Figure 9. Student consultation slots and booking status. The interface and sample data may differ at your school.*

# 3. Student guide

## 3.1 Join a class

There are two common ways to join:

1. Go to **My classes** and choose the join action. Enter the class enrollment code shared by the teacher, if joining by code is enabled.
2. If the class requires approval, the request appears as pending. Wait for the teacher or administrator to approve it; a pending request does not grant access to course content.
3. Alternatively, an administrator or teacher can add your account directly or send an invitation to your e-mail address. Open **My classes**, review the invitation and choose **Accept** or **Decline**. Accept it and finish account setup; contact the teacher/admin if the invite belongs to the wrong account.

If a code is rejected, check that it is current and typed exactly. Teachers can disable or regenerate codes. Contact the class teacher or school administrator if you are unsure which class to join.

![Student My classes page, including available classes and invitations.](manual-assets/student-classes-and-invitations.png)

*Figure 10. Student My classes page, including available classes and invitations. The interface and sample data may differ at your school.*

![Join-by-code dialog; the school may require teacher approval.](manual-assets/student-join-with-code.png)

*Figure 11. Join-by-code dialog; the school may require teacher approval. The interface and sample data may differ at your school.*

## 3.2 Open a class

Select a class card to open its **Overview**. It provides class information, syllabus/outcomes where supplied, recent announcements and shortcuts to common work. Tabs provide the following:

- **Lessons** — modules and lessons published by the teacher.
- **Assignments** — instructions, due dates and submission status.
- **Quizzes** — quizzes, practice and examinations available to you.
- **Attendance** — attendance history and correction requests where supported.
- **Grades** — your released scores and grade explanations.
- **Discussions** — class threads and replies.
- **Resources** — shared files, links, readings and videos.
- **Announcements** — class announcements and comments when enabled.
- **People** — classmates only when the teacher has made the roster visible.

Archived classes may remain visible as a record but are read-only.

![Student class overview with continue learning, progress, schedule, announcements and teacher contact](manual-assets/student-class-overview.png)

*Figure 12. A class overview. The available shortcuts and details depend on the class and your role.*

![Student class Lessons tab showing published modules.](manual-assets/student-lessons-and-modules.png)

*Figure 13. Student class Lessons tab showing published modules. This genuine application screenshot contains illustrative demo data.*

## 3.3 Study lessons and modules

A **module** groups lessons by topic, unit or week. Open a published module, then select a lesson. Lessons may contain formatted text, images, links, videos, files, activities and self-checks. Follow prerequisites in order; a later lesson may remain locked until the earlier requirement is complete. Mark lessons complete when you finish them. Progress is recorded for the class and may be visible to the teacher.

For long modules, choose the book/reader view where available. It presents the module as a sequence of chapters and includes reading controls such as typography or page layout where supported. Return to the module outline to switch lessons or review your progress.

You may bookmark learning items for later and highlight text with a private note. Bookmarks and highlights are personal: other students and teachers do not see your private highlights. Remove or recolour a highlight from the reader controls. After you complete the final published chapter in a module, **AI Study Coach** appears if your teacher has enabled it for students. Use it to review takeaways, flashcards and ungraded recall questions. If it is disabled, ask your teacher; the coach is a study aid, not a submitted assessment or official grade.

![Student lessons tab showing a module outline and Read as book control](manual-assets/student-lessons.png)

*Figure 14. Published module and lesson outline from the student view.*

![Module opened in the book-style reader.](manual-assets/student-book-reader.png)

*Figure 15. Module opened in the book-style reader. The interface and sample data may differ at your school.*

![Final lesson and Study Coach state. Availability depends on completion and the teacher setting.](manual-assets/student-reader-and-study-coach.png)

*Figure 16. Final lesson and Study Coach state. Availability depends on completion and the teacher setting. The interface and sample data may differ at your school.*

## 3.4 Submit an assignment

1. Open **Assignments** and select the assignment. Read the full instructions, allowed submission types, attempts, deadline, late policy and any rubric before starting.
2. Choose **Start** or **Submit**. Enter text if text is allowed and/or attach the requested files. On phones, photos may be resized before upload. If the connection drops while a file is being sent, the app tries again by itself; a file that still does not arrive stays on the page with **Try again**, so you never have to find the file again.
3. Review the submission and select **Submit**. Wait for the confirmation/status change; do not assume a file uploaded if it is not listed.
4. Before the deadline, you may be able to replace or resubmit work if the teacher permits it. Check the attempt/status information on the assignment page.
5. After grading, open the returned work to see the score, teacher feedback, rubric details and any late penalty. A saved teacher score may not be visible until work is returned.

If a deadline has passed, the assignment may still accept late work depending on its settings. A late penalty, when enabled, appears alongside the raw score. Ask the teacher before submitting a duplicate if the first submission is shown as received.

![Student assignment list and due/status information.](manual-assets/student-assignments.png)

*Figure 17. Student assignment list and due/status information. The interface and sample data may differ at your school.*

![Assignment detail with instructions, submission and feedback areas.](manual-assets/student-assignment-details.png)

*Figure 18. Assignment detail with instructions, submission and feedback areas. The interface and sample data may differ at your school.*

## 3.5 Take a quiz or examination

1. Open the quiz and review availability, time limit, number of attempts, instructions and any fairness/strict rules before starting.
2. Start only when ready. A timed quiz uses a server-enforced timer; keep the page open and your connection stable. Answers are autosaved, but wait for save indicators and final submission confirmation.
3. Work through each part and question. Discenda supports multiple choice, multiple response, true/false, modified true/false, identification, short answer, fill in the blanks, matching, ordering, essay, file upload and programming questions. Some quizzes draw questions randomly from a pool. Use the navigation and part names to keep your place; question shuffling does not change the teacher's part sequence.
4. Review unanswered questions if time permits, then submit. The attempt is marked automatically where an answer key exists; essays and some files may wait for teacher marking.
5. Results become available according to the teacher's release settings. Do not expect correct answers or scores to appear immediately if results are being held.

### How quiz marking works

Most answer-key questions are marked when you submit. Multiple response and fill-in-the-blank/matching questions can award partial credit. Modified true/false questions may award part of the points for identifying a false statement and the remainder for an accepted correction. Short answers are checked against the teacher's accepted answers; sentence answers may be compared by key ideas rather than exact wording. Essays and file uploads need teacher marking. A short answer with no answer key may also wait for the teacher. If the result is marked pending, wait for the teacher rather than resubmitting another attempt.

### Strict quiz rules

If strict rules are enabled, read the quiz's on-screen instructions before accepting and starting. Depending on configuration, leaving the quiz page or window, copying/pasting question text, screenshots or printing can trigger a warning or end the attempt. The warning count is set by the teacher. Keep the quiz tab in front, close unrelated apps/tabs, disable interruptions, charge the device and avoid reloading. If a technical interruption or a mistaken violation ends an attempt, contact the teacher; only the teacher/administrator can reopen or decide what to do with an ended attempt.

Strict rules are browser-based safeguards, not foolproof proctoring. They may react to device/browser interruptions, and they cannot reliably detect every form of cheating or a second device. See the quiz instructions and the school's assessment policy.

![Student quiz list showing availability and status.](manual-assets/student-quizzes.png)

*Figure 19. Student quiz list showing availability and status. The interface and sample data may differ at your school.*

![Quiz information and pre-attempt details.](manual-assets/student-quiz-details.png)

*Figure 20. Quiz information and pre-attempt details. The interface and sample data may differ at your school.*

## 3.6 Attend class and check in

When your teacher opens a session, use **Check in** or the class **Attendance** tab. Depending on the session, scan the displayed QR code or enter the short code. If location is required, allow the browser to access location while checking in and be physically inside the classroom's allowed radius. Check-ins are accepted only during the session window; the teacher may distinguish late arrivals.

If a QR scan is not working, use the typed code if offered. For location errors, confirm HTTPS, allow location permission, enable device location and try near a window or outdoors briefly if safe. A vague/inaccurate GPS fix may be rejected. Do not share a code; rotating QR codes expire quickly.

Review your attendance record. If it is incorrect, submit a correction request from the attendance page and include a clear explanation. The teacher decides whether to approve it. The app uses location only at check-in when required; coordinates are not retained, though a distance/accuracy result and refused attempt may be retained for the school's configured period.

![Student check-in screen; QR and typed-code options depend on the session.](manual-assets/student-check-in.png)

*Figure 21. Student check-in screen; QR and typed-code options depend on the session. The interface and sample data may differ at your school.*

![Student attendance history and correction-request area.](manual-assets/student-attendance-history.png)

*Figure 22. Student attendance history and correction-request area. The interface and sample data may differ at your school.*

## 3.7 View grades and ask for review

Use **Grades** in the sidebar for an overview, or a class's **Grades** tab for the class-specific grade. Open a period or item to see scores and the explanation of how the published grade was computed. Work that has not been graded or released may be absent or marked pending. The teacher may use weighted categories, grading scales, transmutation or an override; the page distinguishes computed and adjusted values where applicable.

If a score appears incorrect, open the grade item or choose the review/question action. Explain specifically which item you are asking about and why. A review request is not a grade change; the teacher responds and decides whether to amend the record. You will receive a notification when there is a response.

If anonymous class ranking is enabled when grades are released, the grade page may show rank using your private class code. Do not share that code. Whether percentages are displayed beside rankings is controlled by the teacher.

![Student class grade view showing a released grading period and grade computation](manual-assets/student-released-grades.png)

*Figure 23. Student grade page for a sample class with a released period. A class with unreleased grades instead explains that no class grades have been released yet.*

![Student grade overview.](manual-assets/student-grades.png)

*Figure 24. Student grade overview. This genuine application screenshot contains illustrative demo data.*

## 3.8 Discussions, announcements, resources and messages

- **Discussions:** open a thread to read and reply. Start a new topic when allowed; use a descriptive title and keep posts relevant and respectful. Teachers may moderate or close discussions.
- **Announcements:** read class and school news. Add a comment only when the teacher enabled comments. Announcement audiences may be the whole class or a selected group; students see only announcements addressed to them.
- **Resources:** search or filter shared readings, links, files and videos. Open or download only resources you are authorized to access.
- **Messages:** use direct messages for private questions. For questions that benefit everyone, use a class discussion instead.

![Student discussion thread and reply area.](manual-assets/student-discussion-thread.png)

*Figure 25. Student discussion thread and reply area. The interface and sample data may differ at your school.*

![Student announcement feed.](manual-assets/student-announcements.png)

*Figure 26. Student announcement feed. The interface and sample data may differ at your school.*

![Student class resources.](manual-assets/student-resources.png)

*Figure 27. Student class resources. The interface and sample data may differ at your school.*

![Student class discussion list.](manual-assets/student-discussions.png)

*Figure 28. Student class discussion list. This genuine application screenshot contains illustrative demo data.*

## 3.9 Coding practice

Open **Coding practice** to browse problems and select one. Read the problem statement, input/output format, examples and constraints. Write your program in the editor, choose the language offered and run it against visible examples. Use **Check/Submit** to run the judge tests when enabled. Hidden tests are not shown. A local Python run may happen in your own browser; final judging can require the institution's optional sandbox/judge service. If the judge is unavailable, save your code and contact the teacher. Code in a quiz is governed by the quiz's assessment rules.

![Student coding-practice list.](manual-assets/student-coding-practice.png)

*Figure 29. Student coding-practice list. The interface and sample data may differ at your school.*

![Coding problem workspace; execution availability depends on the configured judge.](manual-assets/student-coding-problem.png)

*Figure 30. Coding problem workspace; execution availability depends on the configured judge. The interface and sample data may differ at your school.*

# 4. Teacher guide

## 4.1 Set up a class and roster

**Campus and department filters.** The class list can be filtered by **Campus** and by **Department**. A teacher opens on their own campus, with **All campuses** and each other campus one choice away; an administrator starts across the whole school and can narrow the same way. The department list follows the chosen campus, so only the colleges that campus has are offered. Each class card shows the campus and college it belongs to, and a class with no campus recorded stays visible to its own teacher rather than being hidden by the default. The filters do not apply to students, whose list is their own enrolments.

On **Classes** you can also arrange your own class cards by dragging them: pick up a card anywhere on it and drop it where you want it, so the classes you are teaching today sit at the front. The card you pick up lifts above the others and follows your pointer, the place it came from is left as a dashed silhouette of the card, and the other cards slide out of the way as you pass them, so you can see the new order before you let go. A normal click still opens the class — a card only starts to drag once the pointer has moved a little, and on a phone a sideways drag picks a card up while an ordinary swipe still scrolls the page. With a keyboard, press Space on a card, move it with the arrow keys, and press Space again to drop it (Escape puts it back). The arrangement is yours alone and is kept with your account, so it follows you to every device: the phone shows the order you set up on the laptop, and it is there again after signing in elsewhere. Students and administrators see the usual order, and it can be changed at any time by dragging again. Only the **Active** list can be arranged; while you are searching, the matches stay in their usual order.

Open **Classes** and choose a class you teach. When you create a class, choose its campus first: the course and section lists then show offerings for that campus. Within it, you can pick a course from any department, not only your own; courses are grouped by department, with your department first, because teachers often teach across colleges. The searchable course picker uses the same visual style as the rest of the system and shows the course code, title and units. The class is filed under the chosen course's department, so the campus and department filters stay accurate, and your own profile keeps its department. A new class takes its campus and college from the section you choose for it, else the course, else your own campus, and its card shows them afterwards. Review its overview and **Settings** first:

- Confirm the class details, schedule, room, syllabus and learning outcomes.
- Decide whether students may join by code and whether their requests require approval.
- Share the enrollment code securely. Turn off code joining when the roster is complete; regenerate a code if it has been exposed.
- Use **People** to review the roster, pending requests, statuses and student details. Approve/decline requests, add students by e-mail or remove/drop participants as permitted.
- Classmate visibility is configurable. Keep it off if students should not see the roster.

At term end, archive the class to preserve its records while making it read-only. Restore it only when edits are needed. A class rollover can create a new term's class with copied setup and draft copies of learning content; it does not copy students or grades. Confirm all copied material before publishing.

![New class form; course/term choices depend on the institution catalogue.](manual-assets/teacher-new-class-form.png)

*Figure 31. New class form; course/term choices depend on the institution catalogue. The interface and sample data may differ at your school.*

![Teacher class roster and enrollment controls.](manual-assets/teacher-people-roster.png)

*Figure 32. Teacher class roster and enrollment controls. The interface and sample data may differ at your school.*

![Class settings, including enrollment and student-facing options.](manual-assets/teacher-class-settings.png)

*Figure 33. Class settings, including enrollment and student-facing options. The interface and sample data may differ at your school.*

![Teacher class list and class creation entry point.](manual-assets/teacher-classes.png)

*Figure 34. Teacher class list and class creation entry point. This genuine application screenshot contains illustrative demo data.*

## 4.2 Build and publish modules and lessons

1. In **Lessons**, create a module with a clear title, description/objectives and optional availability/status settings.
2. Add lessons in the intended order. Use the rich-text editor for formatted instructions, headings, lists, links, images and embedded media; attach files as needed.
3. Configure prerequisites and lesson/module availability deliberately. Drafts and scheduled material are not available to students until their release conditions are met.
4. Preview the module and links, then publish it. Check the student view if possible.
5. Use module progress to see which published lessons students have completed. Progress is a learning signal, not a substitute for assessment.

Module/lesson actions may include edit, reorder, duplicate/copy to other classes, publish/schedule, view progress and delete. When distributing into other classes, review class-specific links, dates and attachments after copying. If enabled in **Class Settings**, students can use AI Study Coach after they complete published chapters.

![Teacher module list and authoring controls.](manual-assets/teacher-modules.png)

*Figure 35. Teacher module list and authoring controls. The interface and sample data may differ at your school.*

![Module/lesson editor. Save drafts and preview before publishing.](manual-assets/teacher-module-editor.png)

*Figure 36. Module/lesson editor. Save drafts and preview before publishing. The interface and sample data may differ at your school.*

![Teacher preview of the module Study Coach; student access is controlled in Class Settings.](manual-assets/teacher-study-coach-preview.png)

*Figure 37. Teacher preview of the module Study Coach; student access is controlled in Class Settings. The interface and sample data may differ at your school.*

## 4.3 Create assignments, collect submissions and grade

1. Open **Assignments** and choose **New assignment**. Add a concise title, instructions, points, availability/deadline/close date and late-work policy.
2. Choose allowed response types (text, files, or both), maximum uploads, resubmission rules and any linked module/lesson/category.
3. Add a rubric if appropriate. Save as a draft, schedule it or publish it. Confirm it appears to students and check the date/time.
4. Review submissions from the assignment or **Submissions** view. Open each response, assess the text/files and leave feedback. Score directly or use the rubric; verify the final total and penalty.
5. Save grades. Return work when ready for students to see scores and feedback. Use bulk download/export where available for offline review, then upload or enter final grades through the appropriate tool.

**Optional CSV score import:** from the assignment's **Submissions** view, choose **Import scores**, download the template, fill the score (or each rubric criterion) and optional feedback columns, then upload the completed CSV. Keep the student ID/number/name columns and headers unchanged. Review the matched students, totals and validation errors before saving. The import saves private grades; it does not return them. Replacing an existing grade requires an explicit confirmation. The file includes student identifiers, so store it securely and do not send it to an unapproved AI service.

A late penalty may be none, a flat percentage or a percentage per late day with a cap. The system retains the raw score and shows the penalty separately. Assignment grade columns can flow into the class gradebook automatically. Review late, missing and resubmitted work before returning scores.

**Graded something by mistake?** A student who handed nothing in still shows **Missing** after the deadline, or **Not submitted** before it, and you can record a score for work handed in on paper. If you did so, or typed a zero before the student had a chance to submit, open that student and choose **Take back grade**. Confirm the dialog: the score, feedback and penalty are removed, the gradebook column goes back to ungraded, and the student returns to **Missing** or **Not submitted** — exactly as before you graded. Any "Graded" notice already sent to them is removed too. If the student had in fact handed work in, the work itself is kept and only the grade is cleared, so it shows as awaiting a grade again. A grade cannot be taken back while its grading period is locked; unlock the period first.

Assignments may be copied to additional classes. Confirm each target class, due date, rubric, category and attachments before publishing the copies.

![Teacher assignment list.](manual-assets/teacher-assignment-list.png)

*Figure 38. Teacher assignment list. The interface and sample data may differ at your school.*

![Assignment creation form.](manual-assets/teacher-assignment-builder.png)

*Figure 39. Assignment creation form. The interface and sample data may differ at your school.*

![Submission review, grading and feedback.](manual-assets/teacher-submissions-and-grading.png)

*Figure 40. Submission review, grading and feedback. The interface and sample data may differ at your school.*

## 4.4 Build question banks, quizzes and examinations

### Create and share questions

Use **Question banks** to store reusable questions. Organize, search, edit and select questions for assessments. Keep answer keys correct and current; only teachers/administrators should access teacher-owned question banks.

### Compose a quiz

1. In a class's **Quizzes** tab, choose **New quiz**.
2. Set title, instructions, points, availability, time limit, attempts and result release behavior.
3. Add questions manually, from a question bank, or from a random pool. Discenda supports multiple choice, multiple response, true/false, modified true/false, identification, short answer, fill in the blanks, matching, ordering, essay, file upload and programming questions.
   - A quiz covers the questions you choose, not a whole module. When adding from a bank, filter by **topic** to see only the questions on the topics this quiz covers.
   - In a **random pool**, pick the **topics** the draw may come from. Tick one topic or several, or leave the list empty for any topic in the bank. A pool never draws from a topic you did not tick, so a quiz can cover, say, two topics of a unit and nothing else. Adding a second rule lets a quiz draw from two different banks.
4. Set points and answer keys. Preview each item. For supported short-answer questions, use accepted answers/keywords and the **Try an answer** helper to check likely marking behavior.
5. Configure quiz parts and shuffling. Questions are taken part by part; shuffling randomizes within a part rather than changing the teacher's part order.
6. Configure **Fairness** rules for a quiz/examination if appropriate, including strict rules and warning count. Practice quizzes can be configured differently. Read the strict-rule manual and school policy before using these controls in a high-stakes exam.
7. Optionally, under **Access and late work**, generate a password for students to enter. Copy it before saving: it cannot be viewed again later. You can generate a replacement or remove it in quiz settings.
8. Save a draft, schedule or publish. Check the student view before the first attempt.

### Import questions

Question import supports pasting structured JSON or selecting supported JSON, Word, PDF or text files. The import preview shows how each question and answer was interpreted. Review and correct the content before saving; imported questions are not automatically trusted. Download questions as JSON for reuse/backup where offered.

### Mark and release results

Most objective questions with answer keys are marked automatically on submission. Some short answers can be marked through configured accepted answers or keyword guidance; essays, files and other subjective responses require teacher review. Open **Results** to inspect attempts, mark pending responses, adjust scores and release results according to the quiz's settings. Item analysis can help identify difficult questions or misconceptions.

If an attempt is flagged under strict rules, review the recorded timeline and answers before acting. You may reopen the attempt, count/submit the answers as they stand, or remove it with a reason. An ended attempt remains failed until a teacher/administrator makes a decision. Reopening can restore time and set a must-continue-by deadline; the timer begins when the student continues.

![Question-bank library.](manual-assets/teacher-question-banks.png)

*Figure 41. Question-bank library. The interface and sample data may differ at your school.*

![Questions in a selected bank.](manual-assets/teacher-question-bank-detail.png)

*Figure 42. Questions in a selected bank. The interface and sample data may differ at your school.*

![Question import preview/source dialog. Review all parsed questions before saving.](manual-assets/teacher-question-import.png)

*Figure 43. Question import preview/source dialog. Review all parsed questions before saving. The interface and sample data may differ at your school.*

![Teacher quiz list.](manual-assets/teacher-quizzes.png)

*Figure 44. Teacher quiz list. The interface and sample data may differ at your school.*

![New quiz settings form.](manual-assets/teacher-new-quiz-form.png)

*Figure 45. New quiz settings form. The interface and sample data may differ at your school.*

![Quiz builder with question and assessment controls.](manual-assets/teacher-quiz-builder.png)

*Figure 46. Quiz builder with question and assessment controls. The interface and sample data may differ at your school.*

![Quiz results and marking workflow.](manual-assets/teacher-quiz-results.png)

*Figure 47. Quiz results and marking workflow. The interface and sample data may differ at your school.*

## 4.5 Attendance management

From the class **Attendance** tab:

1. Start a session and set the start/end time and late threshold.
2. Enable QR, typed code or both. Choose whether location verification is required. If using GPS, select a saved classroom/location and an appropriate radius.
3. Display the rotating QR or code to the class. The live session shows successful check-ins and refused attempts.
4. Close the session or let it expire. Students without a record are marked absent.
5. Use manual marking or correction requests for legitimate exceptions. Explain any manual override required by the system; changes to location-verified/closed sessions may require a reason and are audited.
6. Review class summaries and export records when needed.

Use QR plus GPS together when presence matters, but understand the limits of browser-based geofencing: indoor GPS can be inaccurate, and reported locations can be spoofed. Provide the typed code/manual fallback for accessibility and device issues. Discenda does not continuously track students; location is requested only for an enabled check-in.

![Teacher attendance page and session history.](manual-assets/teacher-attendance-session.png)

*Figure 48. Teacher attendance page and session history. The interface and sample data may differ at your school.*

![Session setup dialog: choose roll call, typed code or QR, and optional location verification.](manual-assets/teacher-attendance-open-session.png)

*Figure 49. Session setup dialog: choose roll call, typed code or QR, and optional location verification. The interface and sample data may differ at your school.*

## 4.6 Gradebook and grade release

### Configure the structure

Open **Gradebook → Setup** before recording scores. Configure grading periods and their weights (e.g., Midterm and Final), then categories and category weights (e.g., quizzes, assignments, projects). Weights must validate before final calculations. Select the intended grading scale and any transmutation/rounding policy with the institution. Attendance may be a category only if an administrator permits it.

### Record and review grades

- Assignments and quizzes can create gradebook columns when connected to a category; scores can flow from the assessment.
- Add manual items for work graded outside Discenda. Enter points, missing or exempt statuses as appropriate; do not use zero when work is exempt or not yet graded.
- Check student and item filters. Review missing work, ungraded submissions and dropped students before computing final grades.
- Use grade history to review changes. A grade override needs a written reason and keeps the computed grade visible beside the adjusted grade.
- Export a class gradebook or fill an available Excel/Word template. Protect exported files because they contain student records.

Discenda calculates category results from points earned/possible, then applies category weights within each period and period weights overall. Categories with no countable work are excluded until they have scores; missing-work behavior is controlled by class policy. Review the displayed computation rather than assuming a simple average.

![Teacher gradebook showing period tabs, category columns, gradebook controls and final-grade action](manual-assets/teacher-gradebook.png)

*Figure 50. Teacher gradebook in a demo class. The example roster and scores are sample data; the page also includes setup, ranking, appeals and release-history areas.*

### Publish, lock and finalize

Publish a period when students may see it. Lock a period to prevent score changes during review; unlocking requires a reason. Submit/finalize final grades only after checking completeness. Finalized grades cannot be changed until reopened with a reason; these actions are recorded. Optional anonymous ranking can be enabled at release/finalization. Choose whether rank displays scores as well as private codes.

![Gradebook weights and settings.](manual-assets/teacher-gradebook-setup.png)

*Figure 51. Gradebook weights and settings. The interface and sample data may differ at your school.*

![Ranking view, when enabled.](manual-assets/teacher-gradebook-ranking.png)

*Figure 52. Ranking view, when enabled. The interface and sample data may differ at your school.*

![Grade review/appeal requests.](manual-assets/teacher-gradebook-appeals.png)

*Figure 53. Grade review/appeal requests. The interface and sample data may differ at your school.*

![Grade release and change history.](manual-assets/teacher-gradebook-release-log.png)

*Figure 54. Grade release and change history. The interface and sample data may differ at your school.*

## 4.7 Resources, discussions, announcements and communication

- **Resources:** add files, links, videos or reading materials for the class. Organize them in the class library or place them in a module/lesson. Students can search and filter; they can bookmark resources for later. Verify the student view and link/file access. Removing a resource can make it unavailable to students.
- **Discussions:** create a topic with a clear title, prompt and optional attachments. Reply to a thread or a specific reply. Teachers can pin a thread, close it to replies, hide it from students or moderate replies when their controls and permissions allow. Use a discussion for shared questions and learning conversations.
- **Class announcements:** post to one class from its **Announcements** tab. Choose whole class or selected students, priority, attachments, comments, pinning and publication/schedule status as available.
- **Multiple-class announcements:** from the main **Announcements** page, select one or more classes and create one message. Discenda creates a separate class-scoped announcement for each selected class and notifies each audience. Multi-class posts are for the whole class; selected-student audience is available for a single class only. Review the selected class list before posting.

![Teacher announcement composer with a multi-class checkbox selector](manual-assets/teacher-multi-class-announcement.png)

*Figure 55. The main announcement composer. Select the target classes before writing and posting the announcement.*
- **Messages:** use direct messages for individual conversations. Keep sensitive class-wide instructions in the relevant class area rather than a private chat.
- **Calendar:** check class events and deadlines; dates associated with assignments, quizzes or class schedules feed into the calendar.
- **Consultations:** set available appointment slots and manage student bookings/requests. Keep availability current and respond to changes.

![Teacher class resource library.](manual-assets/teacher-resources.png)

*Figure 56. Teacher class resource library. The interface and sample data may differ at your school.*

![Teacher discussion list.](manual-assets/teacher-discussions.png)

*Figure 57. Teacher discussion list. The interface and sample data may differ at your school.*

![Thread view with teacher moderation controls.](manual-assets/teacher-discussion-moderation.png)

*Figure 58. Thread view with teacher moderation controls. The interface and sample data may differ at your school.*

![Class announcement page.](manual-assets/teacher-class-announcements.png)

*Figure 59. Class announcement page. The interface and sample data may differ at your school.*

![Main announcement composer for selecting multiple classes.](manual-assets/teacher-multi-class-announcement.png)

*Figure 60. Main announcement composer for selecting multiple classes. The interface and sample data may differ at your school.*

![Teacher calendar.](manual-assets/teacher-calendar.png)

*Figure 61. Teacher calendar. The interface and sample data may differ at your school.*

![Teacher consultation schedule and booking management.](manual-assets/teacher-consultations.png)

*Figure 62. Teacher consultation schedule and booking management. The interface and sample data may differ at your school.*

![Teacher direct-message inbox.](manual-assets/teacher-messages.png)

*Figure 63. Teacher direct-message inbox. The interface and sample data may differ at your school.*

![Announcement composition page and audience settings.](manual-assets/teacher-announcement-composer.png)

*Figure 64. Announcement composition page and audience settings. This genuine application screenshot contains illustrative demo data.*

## 4.8 Class analytics

Open **Analytics** in a class to review overall participation, assignment/quiz submissions, average assessment scores and students who may need attention. Search/filter the roster and open a student to review relevant progress. An at-risk indicator is a prompt for human follow-up, not a diagnosis or final judgment. Use the underlying work, attendance and conversation before deciding on an intervention.

![Class analytics with participation and assessment summaries.](manual-assets/teacher-analytics.png)

*Figure 65. Class analytics with participation and assessment summaries. The interface and sample data may differ at your school.*

## 4.9 Coding problems and AI Studio

- **Coding problems:** teachers can create problems with instructions, language constraints, visible examples and hidden judge tests. Test the problem and expected results before assigning it. Avoid putting sensitive information in test output. Student code execution depends on the configured judge service; their local Python practice runs in the browser.
- **AI Studio:** tools can draft a module, quiz/exam questions, an assignment, a rubric, a coding problem or provide writing help. Use the configured built-in AI provider for direct generation, or use the external-prompt workflow where offered and bring the response back for review. Some tools can use reference files.
  - When drafting quiz/exam questions or an assignment, **Based on** lets you choose the material freely: tick whole modules — one, or several when a quiz spans a unit — or, for a single module, choose **Only some lessons** and tick just the lessons the quiz covers. A draft is made only from what you tick; lessons without text cannot be used. Leave everything unticked to draft from a topic or from text you paste instead.
  - Choosing modules here decides what the draft is made from. Where the quiz or assignment is *listed* in a class (its module and lesson) is a separate choice on the quiz or assignment itself. The service may have a daily request limit. Review every draft for accuracy, bias, accessibility, answer keys and curriculum fit before saving or publishing. AI output is not student-facing until a teacher approves it. Do not enter confidential student data or sensitive personal information into prompts.
- **Rubrics:** create reusable criteria and performance levels. Check point totals and descriptors before attaching a rubric to work. Rubrics can be used to score submissions consistently.

![Teacher coding-problem editor.](manual-assets/teacher-coding-problem-builder.png)

*Figure 66. Teacher coding-problem editor. The interface and sample data may differ at your school.*

![Reusable rubric list and editor.](manual-assets/teacher-rubrics.png)

*Figure 67. Reusable rubric list and editor. The interface and sample data may differ at your school.*

![AI Studio overview and available drafting tools.](manual-assets/teacher-ai-studio.png)

*Figure 68. AI Studio overview and available drafting tools. The interface and sample data may differ at your school.*

![AI quiz/question drafting form.](manual-assets/teacher-ai-quiz-draft.png)

*Figure 69. AI quiz/question drafting form. The interface and sample data may differ at your school.*

![AI assignment drafting form.](manual-assets/teacher-ai-assignment-draft.png)

*Figure 70. AI assignment drafting form. The interface and sample data may differ at your school.*

![AI rubric drafting form.](manual-assets/teacher-ai-rubric-draft.png)

*Figure 71. AI rubric drafting form. The interface and sample data may differ at your school.*

![AI coding-problem drafting form.](manual-assets/teacher-ai-coding-draft.png)

*Figure 72. AI coding-problem drafting form. The interface and sample data may differ at your school.*

![AI writing-help form.](manual-assets/teacher-ai-writing-help.png)

*Figure 73. AI writing-help form. The interface and sample data may differ at your school.*

# 5. Administrator guide

## 5.1 Start-of-term setup

Use the administrator **Setup guide** and complete the institution's chosen workflow:

1. Set institution details and operational defaults.
2. Build the academic catalogue (departments/programmes, courses, sections and terms/semesters) before creating classes that depend on it.
3. Create or invite administrators, teachers and students, or import users from CSV. Check role, e-mail and required identifiers before import.
4. Create classes, assign teachers and set enrollment policies.
5. Enroll students directly or allow class-code requests for teachers to approve.
6. Check permissions, grading scales, attendance limits, security and optional integrations.

Exact catalogue fields depend on the institution's setup. Validate that the current term and course/section combinations are correct before opening enrollment.

![Administrator setup guide and start-of-term overview.](manual-assets/admin-dashboard-setup.png)

*Figure 74. Administrator setup guide and start-of-term overview. The interface and sample data may differ at your school.*

## 5.2 Manage users

Open **Users** to search and filter accounts, view role/status, create or invite users, edit appropriate account fields, approve pending teacher sign-ups, suspend/reactivate accounts or issue a password reset/temporary credential where supported. Use CSV import for bulk setup; follow the template/column guidance shown by the import flow. Resolve invalid rows and duplicates before repeating an import.

A teacher account also records a **campus** next to its department, and a campus must be one of the school's own active campuses. If the department chosen sits in a campus, the campus must be that one or left empty — the two cannot disagree. A teacher's campus decides which campus their class list opens on.

Assign the least privilege needed. Teacher roles can manage classes they own; administrator access is broader. When staff leave, deactivate their account or reassign classes using the school's offboarding process. Never share administrator credentials.

![Administrator users screen with status filters, account search, roles and approval controls](manual-assets/admin-users.png)

*Figure 75. Administrator user management, including approval status and account filters.*

![CSV account import form and template guidance.](manual-assets/admin-user-import.png)

*Figure 76. CSV account import form and template guidance. The interface and sample data may differ at your school.*

## 5.3 Academic catalogue, classes and enrollment

- **Academic catalogue** manages the institution's terms, departments, programmes, courses and sections used to organize classes.

  A department, programme or course **code is unique inside a campus**, not across the whole school. That is deliberate: a college with several campuses commonly offers BSIT — or records CCS as its college — at two of them, and the two are separate records the registrar edits independently. Enter the code again and choose the other campus; within one campus the code is still refused, and the message names the campus that already uses it. A programme or course left without a campus takes its department's campus. A **section** name works the same way, so every campus may have its own BSIT 1A. The spreadsheet template follows the same rule and has a Campus (code) column for these sheets.
- **Classes** lets administrators review or manage classes beyond their own teaching assignment, including status and term context.
- **Enrolment** provides institution-level tools to add or move students and manage enrollment records. Confirm the target class and student before bulk actions.
- Class codes and teacher approval can be controlled by the class settings. Direct enrollment is available to authorized staff.

When making a structural change, consider existing class history and grade records. Prefer archiving completed classes rather than deleting them so the institution retains an academic record.

![Academic catalogue school-year view.](manual-assets/admin-academic-catalogue.png)

*Figure 77. Academic catalogue school-year view. The interface and sample data may differ at your school.*

![Catalogue departments.](manual-assets/admin-catalogue-departments.png)

*Figure 78. Catalogue departments. The interface and sample data may differ at your school.*

![Catalogue programs.](manual-assets/admin-catalogue-programs.png)

*Figure 79. Catalogue programs. The interface and sample data may differ at your school.*

![Catalogue courses.](manual-assets/admin-catalogue-courses.png)

*Figure 80. Catalogue courses. The interface and sample data may differ at your school.*

![Catalogue sections.](manual-assets/admin-catalogue-sections.png)

*Figure 81. Catalogue sections. The interface and sample data may differ at your school.*

![Catalogue grading scales.](manual-assets/admin-catalogue-grading-scales.png)

*Figure 82. Catalogue grading scales. The interface and sample data may differ at your school.*

![Administrator class list and management.](manual-assets/admin-classes.png)

*Figure 83. Administrator class list and management. The interface and sample data may differ at your school.*

![Enrollment management.](manual-assets/admin-enrolment.png)

*Figure 84. Enrollment management. The interface and sample data may differ at your school.*

## 5.4 Permissions and settings

**Permissions** controls which roles may use selected system actions. Review changes carefully and test with a non-admin account; broad permissions can expose student information or enable irreversible operations.

**Settings** includes institution-wide configuration such as:

- institutional name and operational defaults;
- attendance GPS radius limits, accuracy threshold, QR rotation and retention of verification data;
- whether attendance can count toward grades;
- programming features and whether browser-based Python is enabled;
- assessment/grade settings, privacy and communication behavior;
- optional e-mail, AI and code-judge service status as configured by deployment.

Only enable services that have been configured and tested. The app indicates when optional e-mail/AI/judging services are unavailable; a missing integration is not silently simulated.

![Administrator settings page with institution, attendance, grading and service settings](manual-assets/admin-settings.png)

*Figure 85. Administrator settings. Available settings and values depend on the institution's configuration.*

![Role and permission controls.](manual-assets/admin-permissions.png)

*Figure 86. Role and permission controls. The interface and sample data may differ at your school.*

![Optional service configuration and status.](manual-assets/admin-settings-services.png)

*Figure 87. Optional service configuration and status. The interface and sample data may differ at your school.*

## 5.5 Audit log and privacy requests

The **Audit log** records important administrative and academic actions, such as sensitive changes, grade overrides, finalization and certain attendance/assessment decisions. Use it to investigate a report or verify who changed a record. It is not a substitute for documenting decisions in the relevant class workflow.

The **Privacy** page describes personal-data handling to users. Respond to access, correction and deletion requests according to institutional policy and applicable law. Before exporting data, confirm the requester is authorized, minimize the data, store files securely and remove temporary copies when no longer needed.

![Administrative audit log.](manual-assets/admin-audit-log.png)

*Figure 88. Administrative audit log. The interface and sample data may differ at your school.*

![Privacy notice shown to users.](manual-assets/privacy-notice.png)

*Figure 89. Privacy notice shown to users. The interface and sample data may differ at your school.*

## 5.6 Optional services and deployment boundaries

The application can operate without these integrations, but affected features may be limited:

- **E-mail:** invitation, verification and reset messages need SMTP. Without it, administrators may need to issue a reset and users must contact the school.
- **AI authoring:** requires an enabled AI provider. If unavailable, no AI draft is generated.
- **Code judging:** requires a configured sandbox/judge for final test execution. Browser-only Python practice is separate.
- **Map tiles:** a map can fall back to a plain location grid or typed coordinates.
- **Push notifications:** require browser/device permission and a configured push service.

Technical hosting, database backup, migration, mail server and security configuration are deployment responsibilities; this user manual is not an installation guide. See the project's deployment documentation or contact the system operator.

# 6. Privacy, safety and troubleshooting

## 6.1 Protect school data

Use a unique password and sign out from shared devices. Do not share invitation links, QR codes, attendance codes, ranking codes or reset links. Do not export student records to public or personal shared locations. Teachers should share only the information needed for the intended class audience. Administrators should use least-privilege access and retain exports only as long as necessary.

## 6.2 Attendance location privacy

Location is requested only during a check-in when the teacher enables it. The server checks the reported position against the classroom radius. Coordinates are not stored; a distance and accuracy measure and refused attempt may be stored temporarily under the institution's retention setting. GPS can be unreliable indoors. Students should contact the teacher if check-in fails despite being present.

## 6.3 Quiz integrity and technical limits

Strict quiz controls can detect some browser events, but cannot reliably detect every external device or behavior. Accidental interruptions can be recorded. For a high-stakes assessment, teachers should set sensible warnings, communicate expectations, offer an exception process and review event logs fairly. Students should raise technical issues promptly rather than repeatedly restarting.

## 6.4 Common problems

| Problem | What to try |
|---|---|
| I cannot sign in | Check e-mail spelling and password case. Use password reset if configured; otherwise contact the administrator. Wait if the account is temporarily locked. |
| I graded a student who handed nothing in | Open the student under **Submissions** and choose **Take back grade**. They return to **Missing** (or **Not submitted** before the deadline) with no score, and the gradebook column goes back to ungraded. If the grading period is locked, unlock it first. |
| My class is missing | Check you are signed in to the correct account. A join request may still be pending; ask the teacher/admin to confirm enrollment. |
| I cannot open a lesson or assessment | It may be a draft, scheduled for later, restricted by a prerequisite, outside its availability dates, or in a read-only archived class. Contact the teacher if the expected release date has passed. |
| My upload is missing | Check file type/size and connection. Wait for upload completion and confirm the filename appears before submitting. A file that did not arrive stays on the page with **Try again** — the app has already retried a dropped connection a few times, so use that button rather than choosing the file again. Retry only after checking the submission status. |
| A submission is late or not accepted | Check deadline, close date and allowed file/text types. Contact the teacher with the assignment title and submission time. |
| Attendance QR or GPS check-in fails | Confirm the session is open; use typed code if offered; allow camera/location; use HTTPS and retry for an accurate GPS fix. Ask the teacher to verify the session or mark attendance manually. |
| Quiz ended unexpectedly | Do not start a duplicate attempt. Contact the teacher promptly with the quiz name, approximate time and what happened. The teacher can inspect the recorded timeline and decide whether to reopen. |
| A grade is blank | The work may be ungraded, unreleased or exempt. Open the item for status and ask the teacher if the release date has passed. |
| Messages/notifications are not arriving by e-mail | In-app notifications are the primary channel. E-mail and push require configuration and permission. Check the app's notification page. |
| Search returns nothing | Confirm the class/item is published and that your role has access. Try a shorter title or clear filters. |
| The page looks stale | Reload once, check network access and revisit the item. Do not repeat a submission until you confirm whether the first action succeeded. |

When contacting support, include the page/class/assessment name, approximate time, device/browser and a brief description. Do not send passwords, reset links, student records or sensitive screenshots in a public channel.

# 7. Quick reference

## Student tasks

- **Join a class:** My classes → Join → enter code; wait for approval if required.
- **Study:** My classes → class → Lessons → module → lesson; complete prerequisites and mark work complete.
- **Submit:** class → Assignments → assignment → attach/type response → Submit → verify status.
- **Take a quiz:** class → Quizzes → review rules → Start → answer → Submit; contact teacher if ended unexpectedly.
- **Check in:** Check in or Attendance → scan QR/type code → allow location if required.
- **See a grade:** Grades or class → Grades → open period/item; submit a review request if needed.
- **Ask a class question:** Discussions; use Messages for private conversations.

## Teacher tasks

- **Set up roster:** class → Settings/People → configure join policy, share code, approve/add students.
- **Publish lessons:** class → Lessons → create module/lessons → preview → publish or schedule.
- **Collect and return work:** class → Assignments → create → publish → Submissions → grade/feedback → return.
- **Create assessment:** class → Quizzes → compose questions/keys → configure timing/rules → preview → publish → Results.
- **Run attendance:** class → Attendance → start session → show QR/code → close/review.
- **Set gradebook:** class → Gradebook → Setup → items/scores → publish period → finalize when ready.
- **Post to many classes:** main Announcements → New announcement → select classes → compose → Post.

## Administrator tasks

- **Prepare institution:** Setup guide → academic catalogue → users → classes/enrolment → permissions/settings.
- **Resolve access:** Users/Enrolment → verify account, role, class assignment and approval status.
- **Review sensitive changes:** Audit log.
- **Configure optional features:** Settings and deployment configuration; test before enabling for users.

---

**End of manual.** Feature availability and screen labels can change as Discenda evolves; when the app's on-screen instructions differ from this guide, follow the current instructions and your institution's policy.
