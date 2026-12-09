export const roleWorkspaces = {
  "ADMIN": {
    "title": "Administration",
    "description": "Manage registered organisations, access roles and the ingredient catalogue.",
    "actions": [],
    "links": [
      [
        "Administration",
        "Manage organisations and products",
        "Register organisations, assign access and maintain ingredient types."
      ]
    ]
  },
  "SUPPLIER": {
    "title": "Supplier workspace",
    "description": "Register ingredient batches and dispatch your stock to a distribution centre.",
    "actions": [
      "Register batch",
      "Dispatch",
      "Resolve dispute",
      "Report exception",
      "Trace batch"
    ],
    "links": [
      [
        "Evidence",
        "Quality evidence",
        "Register certificates and verify batch documents."
      ]
    ]
  },
  "DISTRIBUTION_CENTRE": {
    "title": "Distribution workspace",
    "description": "Receive supplier deliveries, dispatch stock to restaurants and reconcile shortfalls.",
    "actions": [
      "Receive",
      "Dispatch",
      "Resolve dispute",
      "Report exception",
      "Trace batch"
    ],
    "links": [
      [
        "Evidence",
        "Quality evidence",
        "Record inspections and verify delivery documents."
      ]
    ]
  },
  "RESTAURANT": {
    "title": "Restaurant workspace",
    "description": "Receive deliveries for your restaurant, report shortfalls and acknowledge withdrawals.",
    "actions": [
      "Receive",
      "Record usage",
      "Report exception",
      "Trace batch"
    ],
    "links": [
      [
        "Withdrawals",
        "Withdrawal notices",
        "Check affected lots and acknowledge notices sent to your restaurant."
      ],
      [
        "Evidence",
        "Quality evidence",
        "Register and verify evidence for ingredient batches."
      ]
    ]
  },
  "QUALITY_OFFICER": {
    "title": "Quality workspace",
    "description": "Review evidence, manage batch holds and withdrawals, and settle delivery discrepancies.",
    "actions": [
      "Resolve dispute",
      "Report exception",
      "Trace batch"
    ],
    "links": [
      [
        "Withdrawals",
        "Holds and withdrawals",
        "Place or release holds, issue withdrawals and track restaurant acknowledgements."
      ],
      [
        "Evidence",
        "Quality evidence",
        "Record quality checks and verify supporting files."
      ]
    ]
  },
  "AUDITOR": {
    "title": "Audit workspace",
    "description": "Inspect batch history, review withdrawal records and verify supporting evidence.",
    "actions": [
      "Trace batch"
    ],
    "links": [
      [
        "Evidence",
        "Verify evidence",
        "Compare supporting files with their registered blockchain digests."
      ],
      [
        "Withdrawals",
        "Review withdrawals",
        "Inspect batch status and restaurant acknowledgements."
      ]
    ]
  },
  "TRANSPORTER": {
    "title": "Transport workspace",
    "description": "Report pickup, transit and arrival for shipments assigned to your wallet.",
    "actions": [
      "Update shipment",
      "Report exception",
      "Trace batch"
    ],
    "links": [
      [
        "Evidence",
        "Transport evidence",
        "Register delivery documents and verify existing evidence."
      ]
    ]
  },
  "VIEWER": {
    "title": "Traceability workspace",
    "description": "Look up batch records and inspect their custody history. Ask an administrator to register or activate your organisation for operational access.",
    "actions": [
      "Trace batch"
    ],
    "links": []
  }
};

export function workspaceFor(role) {
  return roleWorkspaces[role] || roleWorkspaces.VIEWER;
}

export function WorkspaceOverview({ session, navigate }) {
  const workspace = workspaceFor(session.role);
  return <section className="panel role-workspace" aria-label={workspace.title}>
    <div className="section-head"><div><h2>{session.org || "Connected wallet"}</h2><p>{session.role.replaceAll("_", " ")} · {session.address.slice(0, 6)}…{session.address.slice(-4)}</p></div></div>
    <div className="workspace-actions">
      {workspace.actions.map(action => <button className="workspace-action secondary" key={action} onClick={() => navigate("Blockchain", action)}><strong>{action}</strong><span>Open {action.toLowerCase()} →</span></button>)}
      {workspace.links.map(([tab, title, description]) => <button className="workspace-action secondary" key={tab} onClick={() => navigate(tab)}><strong>{title}</strong><span>{description}</span></button>)}
    </div>
  </section>;
}
