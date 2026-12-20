// The form's shape for an existing resume (skills are a comma-separated string in the form).
export function resumeToFormValues(/** @type {any} */ resume) {
  const data = resume.structuredData || {};
  return {
    title: resume.title || '',
    summary: data.summary || '',
    skills: (data.skills || []).join(', '),
    experience: (data.experience || []).map((/** @type {any} */ e) => ({
      title: e.title || '',
      company: e.company || '',
      startDate: e.startDate || '',
      endDate: e.endDate || '',
      description: e.description || '',
    })),
    education: (data.education || []).map((/** @type {any} */ e) => ({
      school: e.school || '',
      degree: e.degree || '',
      year: e.year || '',
    })),
  };
}

export function formValuesToPayload(/** @type {any} */ values) {
  return {
    ...values,
    skills: values.skills
      ? values.skills
          .split(',')
          .map((/** @type {any} */ s) => s.trim())
          .filter(Boolean)
      : [],
  };
}
