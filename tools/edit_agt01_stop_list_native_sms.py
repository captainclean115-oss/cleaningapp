#!/usr/bin/env python3
"""Agent layer, Week 1 -- STOP list on the native-SMS path.

send-sms (RingCentral) checks the STOP list server-side. Tenants on
native_sms never reach send-sms: the browser opens the phone's SMS app
directly. This adds the same check in _sendSMS before opening the app,
so one STOP list covers both paths. Fails closed, like send-sms.
"""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

edits = [
    ("native_sms STOP-list check",
     """    var n = String(phoneE164 || '').replace(/[^\\d+]/g, '');
    if (!n) throw new Error('No phone number to send to');
""",
     """    var n = String(phoneE164 || '').replace(/[^\\d+]/g, '');
    if (!n) throw new Error('No phone number to send to');
    // STOP list (mig 138): same list send-sms enforces for RingCentral.
    // Fails closed -- if the list can't be checked, the text app isn't opened.
    var sbStop = window.supabaseClient || (window.PentaAuth && window.PentaAuth.client);
    var bidStop = window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current();
    if (!sbStop || !bidStop) throw new Error('Could not check the STOP list; text not sent');
    var stopRes = await sbStop.rpc('is_contact_suppressed', { p_business_id: bidStop, p_phone: n, p_email: null });
    if (stopRes.error) throw new Error('Could not check the STOP list; text not sent');
    if (stopRes.data === true) {
      var stopErr = new Error('This number is on the STOP list. It can\\'t be texted unless the owner removes it.');
      stopErr.isStopList = true;
      throw stopErr;
    }
"""),
]

if __name__ == "__main__":
    apply_edits(edits)
