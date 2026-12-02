const fail = (message,status=409) => {throw Object.assign(Error(message),{status,statusCode:status});};
const copy = value => structuredClone(value);
const operations = new Set(['policy-sign','policy-evaluate','policy-submit','policy-decide']);

/** Bind review commands to a caller's current, authorized document snapshot.
 * Execute within the application's transaction, or recheck the exact source
 * revision and current authority before persisting the resulting policy state. */
export function createRetainedDocumentReviewAdapter({service,actorId,domainRoles,context={},resolveSubject,authorize}={}) {
  if (!service || typeof resolveSubject !== 'function' || typeof authorize !== 'function' || typeof actorId !== 'string' || !Array.isArray(domainRoles)) fail('Provide the current identity, resource authorization and retained document resolver.',400);
  return {
    execute(operation,body={}) {
      if (!operations.has(operation)) fail('Choose an explicit retained-document review operation.',400);
      if (body.actorId !== undefined && body.actorId !== actorId) fail('The verified acting identity cannot be replaced.',403);
      if (authorize({operation,actorId,context:copy(context)}) !== true) fail('Current access to this document review is required.',403);
      const subject = resolveSubject(copy(body.subject));
      if (!subject || typeof subject.then === 'function' || subject.id !== body.subject?.id || subject.sha256 !== body.subject?.sha256 || typeof subject.authorId !== 'string' || !subject.authorId) fail('Review the exact current retained document and its author.');
      const input = {...copy(body),subject:{id:subject.id,sha256:subject.sha256},authorId:subject.authorId,actorId,context:copy(context)};
      if (operation === 'policy-sign') return service.sign(input,{domainRoles,context});
      if (operation === 'policy-submit') return service.submit(input,{domainRoles,context});
      if (operation === 'policy-decide') {
        if (input.policyId !== undefined) {
          const selected=service.submissions({policyId:input.policyId,subject:input.subject,authorId:input.authorId,context:input.context,actorId});
          if (!selected.submissions?.some(row=>row.id===input.submissionId)) fail('This submission belongs to another document review policy.');
          delete input.policyId;
        }
        return service.decide(input,{domainRoles,context});
      }
      return service.evaluate(input);
    }
  };
}
