const PRIVACY_NOTICE_VERSION = process.env.PRIVACY_NOTICE_VERSION || '2026-12-16';

function getPrivacyNotice() {
  return {
    version: PRIVACY_NOTICE_VERSION,
    contactEmail: process.env.PRIVACY_CONTACT_EMAIL || '',
    legalReviewRequired: true,
    sections: [
      { title: 'Information handled', body: 'The service stores account details such as name, email, role and optional profile fields; institution and asset inventory data; assignments and acceptance records; requests, approvals and messages you submit; security and audit events; and uploaded files.' },
      { title: 'Why it is used', body: 'Information is used to authenticate accounts, manage institutional inventory and service workflows, support collaboration, maintain security and audit history, and provide requested exports or account actions.' },
      { title: 'Service providers', body: 'Depending on your institution configuration, data may be processed by its MongoDB, Redis, SMTP and S3-compatible storage providers, identity provider, and Slack or Microsoft Teams webhook destinations. Administrators choose and operate these services.' },
      { title: 'Retention and deletion', body: 'Deleted records are retained for the configured recovery period, then may be permanently removed by the retention process. Audit and privacy-request records have separate configured retention periods. Encrypted backups may retain data until their backup retention period expires.' },
      { title: 'Your choices and requests', body: 'You can update optional product-update consent, request a copy or correction of your information, ask for deletion or restriction, and review request status from Privacy Center. An administrator reviews identity and legal or operational retention requirements before completing a request.' },
      { title: 'Security and contact', body: 'The application uses authentication, role and institution checks, audit logging, security headers and encrypted backup archives. Transport security, database encryption at rest, provider security and operational monitoring depend on deployment configuration. Contact your institution administrator or the configured privacy contact for questions.' },
    ],
  };
}

module.exports = { PRIVACY_NOTICE_VERSION, getPrivacyNotice };
