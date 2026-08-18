revoke execute on function public.get_appointment_manager_v1(date)
  from authenticated;

revoke execute on function public.manage_equipment_appointment_v1(
  uuid, text, timestamptz, timestamptz, timestamptz, text
) from authenticated;
