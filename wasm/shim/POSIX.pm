package POSIX;  # minimal pure-Perl shim for zeroperl (POSIX XS is disabled there)
use strict; use Exporter 'import';
our @EXPORT_OK = qw(ceil floor fmod HUGE_VAL DBL_MAX INT_MAX setlocale LC_TIME LC_ALL LC_NUMERIC LC_CTYPE strftime);
sub floor { my $x = shift; my $i = int($x); $i-- if $x < 0 && $i != $x; $i }
sub ceil  { my $x = shift; my $i = int($x); $i++ if $x > 0 && $i != $x; $i }
sub fmod  { my ($a,$b)=@_; $a - $b*int($a/$b) }
sub HUGE_VAL () { 9**9**9 } sub DBL_MAX () { 1.79769313486232e308 } sub INT_MAX () { 2147483647 }
sub LC_ALL () {6} sub LC_TIME () {5} sub LC_NUMERIC () {4} sub LC_CTYPE () {0}
sub setlocale { "C" }
my @mon = qw(Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec); my @day = qw(Sun Mon Tue Wed Thu Fri Sat);
sub strftime { my ($f,@t)=@_; my %m=( Y=>$t[5]+1900, m=>sprintf("%02d",$t[4]+1), d=>sprintf("%02d",$t[3]), H=>sprintf("%02d",$t[2]), M=>sprintf("%02d",$t[1]), S=>sprintf("%02d",$t[0]), b=>$mon[$t[4]], a=>$day[$t[6]//0], z=>'+0000', '%'=>'%' ); $f =~ s/%([A-Za-z%])/$m{$1}\/\/"%$1"/ge; $f }
1;
