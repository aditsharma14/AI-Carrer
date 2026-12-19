// The form's shape for an existing resume (skills are a comma-separated string in the form).
export function resumeToFormValues(resume) {
  const data = resume.structuredData || {};
  return {
    title: resume.title || '',
    summary: data.summary || '',
    skills: (data.skills || []).join(', '),
    experience: (data.experience || []).map((e) => ({
      title: e.title || '',
      company: e.company || '',
      startDate: e.startDate || '',
      endDate: e.endDate || '',
      description: e.description || '',
    })),
    education: (data.education || []).map((e) => ({
      school: e.school || '',
      degree: e.degree || '',
      year: e.year || '',
    })),
  };
}

export function formValuesToPayload(values) {
  return {
    ...values,
    skills: values.skills
      ? values.skills
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [],
  };
}
