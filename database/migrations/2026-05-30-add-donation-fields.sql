use zakumbukumbu;

delimiter //

create procedure add_memorial_donation_column(
  in p_column_name varchar(64),
  in p_column_definition text
)
begin
  if not exists (
    select 1
    from information_schema.columns
    where table_schema = database()
      and table_name = 'memorials'
      and column_name = p_column_name
  ) then
    set @ddl = concat('alter table memorials add column ', p_column_name, ' ', p_column_definition);
    prepare statement from @ddl;
    execute statement;
    deallocate prepare statement;
  end if;
end//

delimiter ;

call add_memorial_donation_column('donation_mpesa', 'text null after summary');
call add_memorial_donation_column('donation_bank', 'text null after donation_mpesa');
call add_memorial_donation_column('donation_paypal', 'text null after donation_bank');

drop procedure add_memorial_donation_column;
